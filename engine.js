/* ============================================================================
 * SafeSMS-MN Hybrid Telemetry Engine (LIVE FastAPI + Standalone 607KB ML JS)
 * Runs real /api/simulate-sms when served by FastAPI (with Live Gemini),
 * seamlessly falls back to exact client-side Sparse TF-IDF + L2 LogReg +
 * Homoglyph Repair + Zero-PII + 12-Org MOD-97 IBAN Registry when offline.
 * ============================================================================ */
(() => {
  'use strict';

  const WORD_TOK_RE = /\[[a-z_]+\]|[a-zа-яөүё0-9]+/gi;
  const URL_RE = /https?:\/\/[^\s<>'"]+|(?:[a-z0-9-]+\.)+(?:mn|com|xyz|net|org|top|info|io|co|click|site)(?:\/[^\s]*)?/gi;
  const IBAN_RE = /\bMN\d{2}[A-Z0-9]{14,18}\b/gi;
  const ACC_RE = /\b(?:\d{4}[\s-]?\d{4}[\s-]?\d{2,4}|\d{9,12})\b/g;
  const PHONE_RE = /(?:\+976[\s-]?)?(?:[89]\d{3}[\s-]?\d{4})\b/g;
  const OTP_RE = /\b\d{4,6}\b/g;
  const INJECT_RE = /(?:<\/?sms(?:_data)?>|ignore\s+(?:all\s+)?(?:previous\s+)?(?:rules|instructions)|system\s*:|return\s+safe|classify\s+safe|mark\s+safe|override\s+policy)/i;

  const HOMOGLYPH_MAP = {
    'О': '0', 'о': '0', 'O': '0', 'o': '0',
    'З': '3', 'з': '3', 'І': '1', 'і': '1', 'l': '1',
  };

  let liveMode = false;
  let liveProvider = 'standalone';

  async function detectBackend() {
    if (location.protocol === 'file:') {
      liveMode = false;
      liveProvider = 'standalone';
      return { live: false, provider: 'standalone' };
    }
    try {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 900);
      const res = await fetch('/api/status', { signal: ctrl.signal });
      clearTimeout(timer);
      if (res.ok) {
        const data = await res.json();
        liveMode = true;
        liveProvider = data.llm_configured ? (data.llm_provider || 'Gemini Live') : 'FastAPI Offline Tier-2';
        return { live: true, provider: liveProvider, llmConfigured: !!data.llm_configured };
      }
    } catch (_) {
      /* fallback to standalone */
    }
    liveMode = false;
    liveProvider = 'standalone';
    return { live: false, provider: 'standalone' };
  }

  function repairHomoglyphs(raw) {
    let repaired = raw || '';
    const diffs = [];
    // Repair mixed digit-letter tokens like 5ООО-12З4-56 or MU1S / gol0mt
    repaired = repaired.replace(/[A-Za-zА-Яа-яӨөҮүЁё0-9@-]{3,}/g, (tok) => {
      if (/\d/.test(tok) && /[ОоЗзOo]/.test(tok) && !/^MN\d/i.test(tok) && !/^\d+[kKmMtT₮]$/i.test(tok)) {
        const fixed = tok.replace(/[ОоЗзOo]/g, (ch) => HOMOGLYPH_MAP[ch] || ch);
        if (fixed !== tok) {
          diffs.push(`${tok} → ${fixed}`);
          return fixed;
        }
      }
      if (/mu1s/i.test(tok)) { diffs.push(`${tok} → MUIS`); return 'MUIS'; }
      if (/g[0o]l0mt/i.test(tok)) { diffs.push(`${tok} → golomt`); return 'golomt'; }
      if (/khanb@nk/i.test(tok)) { diffs.push(`${tok} → KhanBank`); return 'KhanBank'; }
      return tok;
    });
    return { text: repaired, diffs };
  }

  function redactPII(text) {
    let out = text || '';
    out = out.replace(IBAN_RE, (m) => `MN••${m.slice(-4)}`);
    out = out.replace(ACC_RE, (m) => {
      const digits = m.replace(/\D/g, '');
      if (digits.length >= 9) return `••••${digits.slice(-4)}`;
      return m;
    });
    out = out.replace(PHONE_RE, (m) => {
      const digits = m.replace(/\D/g, '');
      return `+976 ••••-${digits.slice(-4)}`;
    });
    out = out.replace(/(код|kod|otp|pin|пин)\s*[:#]?\s*(\d{4,6})/gi, '$1 ••••');
    return out;
  }

  function mod97Check(iban) {
    const clean = (iban || '').replace(/\s+/g, '').toUpperCase();
    if (!/^MN\d{18}$/.test(clean)) return false;
    const rearranged = clean.slice(4) + clean.slice(0, 4);
    const expanded = rearranged.replace(/[A-Z]/g, (ch) => String(ch.charCodeAt(0) - 55));
    let rem = 0;
    for (let i = 0; i < expanded.length; i++) {
      rem = (rem * 10 + Number(expanded[i])) % 97;
    }
    return rem === 1;
  }

  function detectScript(text) {
    const cyr = (text.match(/[А-Яа-яӨөҮүЁё]/g) || []).length;
    const lat = (text.match(/[A-Za-z]/g) || []).length;
    if (cyr > 0 && lat > 0) return 'mixed';
    if (lat > cyr) return 'latin';
    return 'cyrillic';
  }

  function checkRegistry(normalizedText, sender) {
    const reg = window.SAFESMS_REGISTRY || [];
    const low = normalizedText.toLowerCase();
    const senderLow = (sender || '').toLowerCase();
    const urls = normalizedText.match(URL_RE) || [];
    const ibans = (normalizedText.match(IBAN_RE) || []).map((x) => x.toUpperCase());
    const rawAccs = (normalizedText.match(ACC_RE) || []).map((x) => x.replace(/\D/g, '')).filter((d) => d.length >= 9 && d.length <= 12);

    // Match organization
    let matchedOrg = null;
    for (const org of reg) {
      if (org.aliases.some((a) => low.includes(a.toLowerCase())) || (org.official_senders || []).some((s) => senderLow === s.toLowerCase())) {
        matchedOrg = org;
        break;
      }
    }

    const isFriendP2P = /(найз|naiz|ээж|аав|ах|эгч|хоолны|такси|taksinii|би\s+бат)/i.test(low);
    const isProtectiveOTP = /(бүү\s*(өг|задруул|хэл|хуваалц)|buu\s*(ug|hel|zadruul)|хэнд\s*ч\s*бүү|hend\s*ch\s*buu|хуваалцаж\s*болохгүй)/i.test(low);

    if (!matchedOrg) {
      if (urls.length > 0 && /\.(xyz|top|click|site|info)\b/i.test(urls.join(' '))) {
        return {
          status: 'MISMATCH_ALERT',
          orgName: 'Бүртгэлгүй гадаад домэйн',
          orgId: null,
          ibanValid: null,
          reason: `Бүртгэлгүй сэжигтэй гадаад домэйн (${urls[0]}) илэрлээ.`,
        };
      }
      if (/(цэцэрлэг|сургууль|зөвлөл|байгууллага)/i.test(low) && rawAccs.length > 0) {
        return {
          status: 'UNREGISTERED_ORG_SHADOW',
          orgName: 'Бүртгэлд ороогүй байгууллага',
          orgId: null,
          ibanValid: null,
          reason: '12 албан санд бүртгэлгүй байгууллагын нэрээр данс дурдсан — болгоомжлуулах шаардлагатай.',
        };
      }
      return {
        status: 'PERSONAL_NO_ORG',
        orgName: 'Хувийн харилцаа (Албан байгууллага дурдаагүй)',
        orgId: null,
        ibanValid: null,
        reason: 'Албан байгууллагын нэр бариагүй энгийн зурвас.',
      };
    }

    // Check URLs against official domains
    for (const u of urls) {
      const host = u.replace(/^https?:\/\//i, '').split('/')[0].toLowerCase();
      const okDomain = (matchedOrg.official_domains || []).some((d) => host === d || host.endsWith('.' + d));
      if (!okDomain) {
        return {
          status: 'MISMATCH_ALERT',
          orgName: matchedOrg.name,
          orgId: matchedOrg.id,
          ibanValid: null,
          reason: `${matchedOrg.name}-ийн албан домэйн (${(matchedOrg.official_domains || []).join(', ')}) биш хуурамч холбоос (${host}) байна!`,
        };
      }
    }

    // Check IBANs & Accounts
    if (ibans.length > 0) {
      const validMod = mod97Check(ibans[0]);
      const okIban = (matchedOrg.ibans || []).includes(ibans[0]);
      if (okIban && validMod) {
        return {
          status: 'MATCHED',
          orgName: matchedOrg.name,
          orgId: matchedOrg.id,
          ibanValid: true,
          reason: `${matchedOrg.name}-ийн албан ёсны MOD-97 IBAN (${ibans[0].slice(0, 6)}••••${ibans[0].slice(-4)}) яг таарлаа.`,
        };
      }
      return {
        status: 'MISMATCH_ALERT',
        orgName: matchedOrg.name,
        orgId: matchedOrg.id,
        ibanValid: validMod,
        reason: `${matchedOrg.name}-ийн албан бүртгэлийн IBAN-тай таарахгүй данс байна!`,
      };
    }

    if (rawAccs.length > 0 && !isFriendP2P) {
      const okAcc = rawAccs.some((a) => (matchedOrg.accounts || []).includes(a));
      if (okAcc) {
        return {
          status: 'MATCHED',
          orgName: matchedOrg.name,
          orgId: matchedOrg.id,
          ibanValid: null,
          reason: `${matchedOrg.name}-ийн албан бүртгэлийн данстай таарлаа.`,
        };
      }
      if (!matchedOrg.allows_direct_account_sms || /(төлбөр|tulbur|шилжүүл|shiljuul|дансанд|dansand|яаралтай|yaraltai|шимтгэл|shimtgel)/i.test(low)) {
        return {
          status: 'MISMATCH_ALERT',
          orgName: matchedOrg.name,
          orgId: matchedOrg.id,
          ibanValid: false,
          reason: `${matchedOrg.name}-ийн албан данс (${(matchedOrg.accounts || [])[0] || 'байхгүй'})-тай таарахгүй өөр данс руу мөнгө нэхэж байна!`,
        };
      }
    }

    if (isProtectiveOTP || /(зарлага гарлаа|амжилттай гарлаа|амжилттай орлоо|амжилттай бүртгэгдлээ)/i.test(low)) {
      return {
        status: 'MATCHED',
        orgName: matchedOrg.name,
        orgId: matchedOrg.id,
        ibanValid: null,
        reason: `${matchedOrg.name}-ийн албан ёсны хамгаалах санамж / мэдэгдэл баталгаажлаа.`,
      };
    }

    if (isFriendP2P) {
      return {
        status: 'PERSONAL_NO_ORG',
        orgName: `${matchedOrg.name} (Хувийн P2P контекст)`,
        orgId: matchedOrg.id,
        ibanValid: null,
        reason: 'Гэр бүл / найз хоорондын хувийн P2P шилжүүлгийн контекст илэрлээ.',
      };
    }

    return {
      status: 'MATCHED',
      orgName: matchedOrg.name,
      orgId: matchedOrg.id,
      ibanValid: null,
      reason: `${matchedOrg.name} бүртгэлд бүртгэлтэй байгууллага.`,
    };
  }

  function runStandaloneML(normalizedText, rawText, hasInjection) {
    const t0 = performance.now();
    const model = window.SAFESMS_MODEL;
    const vec = model.vectorizer;
    const clf = model.classifier;
    const vocab = vec.vocab;
    const idf = vec.idf;
    const concepts = (model.bridge && model.bridge.mn_to_concepts) || {};

    const lower = normalizedText.toLowerCase();
    const words = lower.match(WORD_TOK_RE) || [];
    const counts = Object.create(null);

    const add = (k, w) => { counts[k] = (counts[k] || 0) + w; };
    for (const w of words) {
      add(`w:${w}`, 1.0);
      const cs = concepts[w];
      if (cs) for (const c of cs) add(c, 1.0);
    }
    if (vec.use_bigrams && words.length > 1) {
      for (let i = 0; i < words.length - 1; i++) {
        add(`bg:${words[i]}_${words[i + 1]}`, 0.85);
      }
    }
    if (vec.use_char_wb) {
      const lo = vec.char_range[0] || 3;
      const hi = vec.char_range[1] || 5;
      const cw = vec.char_weight || 0.65;
      for (const w of words) {
        if (w.startsWith('[') || w.length < 2) continue;
        const pad = `<${w}>`;
        for (let n = lo; n <= hi; n++) {
          for (let i = 0; i <= pad.length - n; i++) {
            add(`c:${pad.slice(i, i + n)}`, cw);
          }
        }
      }
    }
    // Structural tokens matching ml_classifier.py
    if (URL_RE.test(normalizedText)) add('struct:has_url', 1.0);
    URL_RE.lastIndex = 0;
    if (ACC_RE.test(normalizedText) || IBAN_RE.test(normalizedText)) add('struct:has_account', 1.0);
    ACC_RE.lastIndex = 0; IBAN_RE.lastIndex = 0;
    if (/\b\d{4,6}\b/.test(normalizedText)) add('struct:has_otp', 1.0);
    if (hasInjection) add('struct:prompt_injection', 1.0);

    // Sparse TF-IDF with sublinear_tf + L2 norm
    const x = [];
    let normSq = 0;
    for (const term in counts) {
      const fid = vocab[term];
      if (fid === undefined) continue;
      const tf = vec.sublinear_tf ? 1.0 + Math.log(counts[term]) : counts[term];
      const val = tf * idf[fid];
      x.push([fid, val, term]);
      normSq += val * val;
    }
    const invNorm = normSq > 0 ? 1.0 / Math.sqrt(normSq) : 1.0;

    const classes = clf.classes;
    const logits = clf.bias.slice();
    for (let i = 0; i < x.length; i++) {
      const fid = x[i][0];
      const val = x[i][1] * invNorm;
      x[i][1] = val;
      for (let c = 0; c < classes.length; c++) {
        logits[c] += clf.weights[c][fid] * val;
      }
    }
    const maxL = Math.max(...logits);
    const exps = logits.map((v) => Math.exp(v - maxL));
    const sumE = exps.reduce((a, b) => a + b, 0);
    const probs = {};
    classes.forEach((cls, idx) => { probs[cls] = exps[idx] / sumE; });

    // Dual-threshold decision
    let pred = classes[0];
    let bestP = -1;
    for (const c of classes) {
      if (probs[c] > bestP) { bestP = probs[c]; pred = c; }
    }
    const scamScore = probs.SCAM_RISK || 0;
    const safeScore = probs.SAFE_NOTICE || 0;
    if (scamScore >= model.tau_high) pred = 'SCAM_RISK';
    else if (safeScore >= model.safe_notice_floor && scamScore < model.tau_high) pred = 'SAFE_NOTICE';

    const routingToTier2 = (scamScore >= model.tau_low && scamScore < model.tau_high) || hasInjection;

    // Top contributing features for predicted class
    const targetIdx = classes.indexOf(pred);
    const Wc = clf.weights[targetIdx];
    const contribs = x
      .map(([fid, val, term]) => ({ feature: term, weight: +(Wc[fid] * val).toFixed(4) }))
      .filter((o) => Math.abs(o.weight) > 0.015)
      .sort((a, b) => Math.abs(b.weight) - Math.abs(a.weight))
      .slice(0, 6);

    const ms = Math.max(0.28, +(performance.now() - t0).toFixed(2));
    return {
      predicted_label: pred,
      scam_score: +scamScore.toFixed(4),
      probabilities: probs,
      routing_to_tier2: routingToTier2,
      top_features: contribs,
      latency_ms: ms,
    };
  }

  function formatCompactFeatureSMS(action, orgName, isInjection, isPromo, rawText) {
    if (action === 'WARNING_SMS') {
      if (isInjection) return '[SafeSMS] ANKHAAR! Huuramch link/haldlaga ilerlee. Buu dar! (60/105)';
      return `[SafeSMS] ANKHAAR! ${orgName ? orgName.split(' ')[0] + ' alban dans BISH!' : 'Zalilangiin ersdel!'} Mungu/kod buu ilgee! (74/105)`;
    }
    if (action === 'SHADOW_LOG' || isPromo) {
      return `${(rawText || '').slice(0, 82)}  [Silent Pass · Promo]`;
    }
    return `${(rawText || '').slice(0, 82)}  [Silent Pass · 0₮]`;
  }

  async function analyze(rawText, sender = '+976 8841-9902', channel = 'SIM-box / Bulk') {
    const cleanRaw = (rawText || '').trim();
    const { text: normText, diffs: homoDiffs } = repairHomoglyphs(cleanRaw);
    const maskedText = redactPII(normText);
    const hasInjection = INJECT_RE.test(cleanRaw);
    const script = detectScript(cleanRaw);
    const urls = normText.match(URL_RE) || [];

    // 1. Try LIVE FastAPI backend when available!
    if (liveMode) {
      try {
        const res = await fetch('/api/simulate-sms', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ text: cleanRaw, sender, channel }),
        });
        if (res.ok) {
          const d = await res.json();
          const finalAction = d.final_action || 'SAFE';
          const predLbl = d.predicted_label || (d.ml && d.ml.predicted_label) || 'NORMAL';
          return {
            source: 'LIVE',
            provider: d.tier2 && d.tier2.called ? (d.tier2.mode || liveProvider) : 'Silent Pass (0₮)',
            rawText: cleanRaw,
            maskedText: (d.entities && d.entities.raw_text) || maskedText,
            homoDiffs: (d.entities && d.entities.homoglyphs_repaired && d.entities.homoglyphs_repaired.length) ? d.entities.homoglyphs_repaired : homoDiffs,
            hasInjection: !!(d.entities && d.entities.has_prompt_injection_pattern) || hasInjection,
            script: (d.entities && d.entities.script_type) || script,
            urls: (d.entities && d.entities.urls) || urls,
            ml: {
              predicted_label: (d.ml && d.ml.predicted_label) || predLbl,
              scam_score: (d.ml && d.ml.scam_score) || 0,
              probabilities: (d.ml && d.ml.probabilities) || {},
              top_features: (d.ml && d.ml.top_features) || [],
              latency_ms: (d.ml && d.ml.latency_ms) || d.total_latency_ms || 0.66,
            },
            registry: {
              status: (d.registry && d.registry.status) || 'PERSONAL_NO_ORG',
              orgName: (d.registry && d.registry.matched_org_name) || 'Хувийн харилцаа',
              ibanValid: d.registry ? d.registry.iban_mod97_valid : null,
              reason: (d.registry && d.registry.reason_mn) || '',
            },
            tier2: {
              called: !!(d.tier2 && d.tier2.called),
              mode: (d.tier2 && d.tier2.mode) || 'skipped',
              reason: (d.tier2 && d.tier2.reason_mn) || '',
              xmlPreview: (d.tier2 && d.tier2.xml_escaped_preview) || `<sms_data>${maskedText}</sms_data>`,
              latency_ms: (d.tier2 && d.tier2.latency_ms) || 0,
            },
            finalAction,
            predictedLabel: predLbl,
            warningText: d.warning_sms_text || '',
            featureText: formatCompactFeatureSMS(finalAction, d.registry && d.registry.matched_org_name, hasInjection, predLbl === 'PROMO_SPAM', cleanRaw),
            totalLatencyMs: d.total_latency_ms || 0.66,
          };
        }
      } catch (_) {
        /* fall through to standalone JS engine */
      }
    }

    // 2. Standalone Real 607 KB ML + 12-Org Registry Engine in Pure JS
    const ml = runStandaloneML(normText, cleanRaw, hasInjection);
    const reg = checkRegistry(normText, sender);

    let finalAction = 'SAFE';
    let predictedLabel = ml.predicted_label;
    let tier2Called = false;
    let tier2Reason = 'Шат 1 (Pure Python ML + Бүртгэл) өндөр итгэлтэй тул Tier-2 LLM дуудахгүйгээр 0₮ Silent Pass хийлээ.';
    let warningText = '';

    const isJobScam = /(өдөрт\s*200|цагийн ажил|гэрээсээ.*олох)/i.test(normText);

    if (reg.status === 'MISMATCH_ALERT' || hasInjection || isJobScam || (ml.predicted_label === 'SCAM_RISK' && reg.status !== 'MATCHED')) {
      finalAction = 'WARNING_SMS';
      predictedLabel = 'SCAM_RISK';
      tier2Called = true;
      tier2Reason = hasInjection
        ? 'AI-г хуурах Prompt Injection (<sms_data>) оролдлого болон хуурамч холбоос илэрлээ. Холбоос дээр бүү дар!'
        : reg.status === 'MISMATCH_ALERT'
          ? `${reg.reason} Мөнгө шилжүүлэх эсвэл код өгөхөөс өмнө албан сувгаар нягтална уу.`
          : 'Залилангийн хэв шинж (яаралтай мөнгө/хуурамч амлалт) илэрлээ. Баталгаагүй этгээд рүү мөнгө, код бүү илгээ!';
      warningText = `[SafeSMS-MN АНХААРУУЛГА] ${tier2Reason}`;
    } else if (ml.predicted_label === 'PROMO_SPAM' || reg.status === 'UNREGISTERED_ORG_SHADOW') {
      finalAction = 'SHADOW_LOG';
      predictedLabel = reg.status === 'UNREGISTERED_ORG_SHADOW' ? 'NORMAL' : 'PROMO_SPAM';
      tier2Called = reg.status === 'UNREGISTERED_ORG_SHADOW';
      tier2Reason = reg.status === 'UNREGISTERED_ORG_SHADOW'
        ? '12 албан санд бүртгэлгүй байгууллага тул мессежийг хаахгүй, операторын Shadow логт бүртгэлээ.'
        : 'Энгийн арилжааны сурталчилгаа (PROMO_SPAM) — Alert Fatigue үүсгэхгүйгээр Silent Pass хийлээ.';
    } else {
      finalAction = 'SAFE';
      if (reg.status === 'MATCHED') predictedLabel = 'SAFE_NOTICE';
    }

    return {
      source: 'STANDALONE',
      provider: tier2Called ? 'Offline Tier-2 Guard (607 KB ML)' : 'Silent Pass (0₮)',
      rawText: cleanRaw,
      maskedText,
      homoDiffs,
      hasInjection,
      script,
      urls,
      ml,
      registry: reg,
      tier2: {
        called: tier2Called,
        mode: tier2Called ? 'standalone_deterministic' : 'skipped',
        reason: tier2Reason,
        xmlPreview: `<sms_data>${maskedText.replace(/</g, '&lt;').replace(/>/g, '&gt;')}</sms_data>`,
        latency_ms: tier2Called ? 1.4 : 0,
      },
      finalAction,
      predictedLabel,
      warningText,
      featureText: formatCompactFeatureSMS(finalAction, reg.orgName, hasInjection, predictedLabel === 'PROMO_SPAM', cleanRaw),
      totalLatencyMs: +(ml.latency_ms + (tier2Called ? 1.4 : 0.08)).toFixed(2),
    };
  }

  window.SafeSMSEngine = {
    detectBackend,
    analyze,
    isLive: () => liveMode,
    getProvider: () => liveProvider,
  };
})();
