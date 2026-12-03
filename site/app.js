(() => {
  const GUS = ["종로구","중구","용산구","성동구","광진구","동대문구","중랑구","성북구","강북구","도봉구","노원구","은평구","서대문구","마포구","양천구","강서구","구로구","금천구","영등포구","동작구","관악구","서초구","강남구","송파구","강동구"];
  const PAGE = 60;
  const $ = (id) => document.getElementById(id);
  const store = {
    get(k){ try { return JSON.parse(localStorage.getItem(k)); } catch { return null; } },
    set(k,v){ try { localStorage.setItem(k, JSON.stringify(v)); } catch {} },
  };

  let RAW = [], META = null, RATE = window.RULES.defaultRate, IDX = null, shown = PAGE;
  let ROWS = [];                      // 현재 직거래 설정으로 계산된 단지 목록
  const selGu = new Set(store.get("gu") || []);

  const won = (m) => {               // 만원 → "7억 6,000만"
    if (m == null || Number.isNaN(m)) return "–";
    const neg = m < 0; m = Math.round(Math.abs(m));
    const eok = Math.floor(m / 10000), man = m % 10000;
    const s = !eok ? `${man.toLocaleString()}만` : man ? `${eok}억 ${man.toLocaleString()}만` : `${eok}억`;
    return (neg ? "-" : "") + s;
  };
  const pyeong = (a) => (a / 3.3058).toFixed(1);
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
  const median = (xs) => {
    if (!xs.length) return null;
    const s = [...xs].sort((a, b) => a - b), m = s.length >> 1;
    return s.length % 2 ? s[m] : Math.round((s[m - 1] + s[m]) / 2);
  };
  const distKm = (a, b, c, d) => {
    const r = 6371, p1 = a * Math.PI / 180, p2 = c * Math.PI / 180;
    const dp = p2 - p1, dl = (d - b) * Math.PI / 180;
    const h = Math.sin(dp / 2) ** 2 + Math.cos(p1) * Math.cos(p2) * Math.sin(dl / 2) ** 2;
    return 2 * r * Math.asin(Math.sqrt(h));
  };
  const isoMinus = (d, days) => new Date(d.getTime() - days * 864e5).toISOString().slice(0, 10);

  // ------------------------------------------------ 직거래 포함 여부에 따라 통계 계산
  // 주간 가격지수: 거래일 시점 지수 → 최신 지수 비율로 오늘 시점 환산
  function idxAt(gu, date) {
    const ser = IDX?.series?.[gu]; if (!ser || !ser.length) return null;
    let v = ser[0][1];
    for (const [d, x] of ser) { if (d <= date) v = x; else break; }
    return v;
  }
  const idxLatest = (gu) => { const ser = IDX?.series?.[gu]; return ser && ser.length ? ser[ser.length - 1][1] : null; };

  function compute() {
    const withDirect = $("direct").checked;
    const useAdj = $("pbasis").value !== "raw";
    const ref = new Date(META.generatedAt);
    const d30 = isoMinus(ref, 30), d90 = isoMinus(ref, 90), d120 = isoMinus(ref, 120), d180 = isoMinus(ref, 180);
    ROWS = [];
    for (const it of RAW) {
      const ts = withDirect ? it.t : it.t.filter((x) => !x[3]);
      if (!ts.length) continue;
      const p3 = ts.filter((x) => x[0] >= d90).map((x) => x[1]);
      const pp = ts.filter((x) => x[0] < d90 && x[0] >= d180).map((x) => x[1]);
      const s3 = median(p3), s6 = median(ts.map((x) => x[1]));
      const raw = s3 ?? s6;
      // 시점 보정가(추정): 각 거래가 × (최신 지수 / 거래 당시 지수)
      const last = idxLatest(it.g);
      const adjOf = (x) => { const v = idxAt(it.g, x[0]); return last && v ? x[1] * last / v : null; };
      const a3 = ts.filter((x) => x[0] >= d90).map(adjOf).filter((v) => v != null);
      // 추정치라 100만 원 단위로 반올림
      const adj = last ? Math.round((median(a3.length ? a3 : ts.map(adjOf).filter((v) => v != null)) || 0) / 100) * 100 || null : null;
      const price = useAdj && adj ? adj : raw;
      // 거래량: 신고가 거의 끝난 구간(30~120일 전)으로 계산 → 이번 달 미집계 영향 제거
      const n3 = ts.filter((x) => x[0] >= d120 && x[0] < d30).length;
      const W = window.RULES.work;
      const wk = it.lat ? distKm(it.lat, it.lng, W.lat, W.lng) : null;
      const walk = it.sm != null ? Math.round(it.sm * window.RULES.walkFactor / window.RULES.walkMPerMin) : null;
      ROWS.push({
        ...it, ts, s3, s6, wk, walk, c3: p3.length, n3, c6: ts.length, sp: median(pp), price, raw, adj,
        adjPct: adj && raw ? (adj - raw) / raw * 100 : null,
        lo: p3.length ? Math.min(...p3) : null, hi: p3.length ? Math.max(...p3) : null,
        nd: it.t.filter((x) => x[3]).length,
        jr: it.j && raw ? Math.round(it.j / raw * 1000) / 10 : null,
        tr: s3 && median(pp) ? (s3 - median(pp)) / median(pp) * 100 : null,
      });
    }
    assessAll();
  }

  // ------------------------------------------------ 대출 계산기
  const CFIELDS = ["income","cash","corp","corpRate","corpTerm","debt","rtype","term","area","radj","first","newlywed"];
  const savedC = store.get("calc") || {};
  CFIELDS.forEach((f) => {
    const el = $(f);
    if (savedC[f] != null) el.type === "checkbox" ? (el.checked = savedC[f]) : (el.value = savedC[f]);
    el.addEventListener("input", () => {
      const o = {}; CFIELDS.forEach((k) => { const e = $(k); o[k] = e.type === "checkbox" ? e.checked : e.value; });
      store.set("calc", o); assessAll(); renderCalc(); render();
    });
  });
  if (savedC.income) $("calcBox").open = true;

  function profile() {
    const n = (id) => parseFloat($(id).value);
    if (!(n("income") > 0) || !(n("cash") >= 0) || $("cash").value === "") return null;
    const C = window.RULES.corpDefault;
    return { income: n("income"), cash: n("cash"), debt: n("debt") || 0, rtype: $("rtype").value,
             corp: n("corp") || 0, corpRate: Number.isFinite(n("corpRate")) ? n("corpRate") : C.rate,
             corpTerm: n("corpTerm") > 0 ? n("corpTerm") : C.term,
             term: +$("term").value, first: $("first").checked, newlywed: $("newlywed").checked };
  }
  const rate = () => RATE.base + (parseFloat($("radj").value) || 0);

  function assessAll() {
    const p = profile(), r = rate();
    for (const row of ROWS) row.L = p ? Loan.assess(row.price, row.a, p, r) : null;
  }

  function renderCalc() {
    const p = profile(), r = rate(), band = window.RULES.rateBand;
    const rateTxt = `${r.toFixed(2)}% <span class="muted">(${(r - band).toFixed(1)}~${(r + band).toFixed(1)}%)</span>`;
    if (!p) {
      $("calcOut").innerHTML = `<div class="stat"><div class="k">예상 대출금리</div><div class="v">${rateTxt}</div></div>`;
      $("calcHint").textContent = "입력하면 단지마다 매수 가능 여부가 표시돼요";
    } else {
      const d = Loan.dsrLimit(p, r);
      const area = +$("area").value || 84;
      const mp = Loan.maxPrice(p, r, area);
      const ex = Loan.assess(mp, area, p, r);
      $("calcOut").innerHTML = `
        <div class="stat"><div class="k">예상 대출금리</div><div class="v">${rateTxt}</div></div>
        <div class="stat"><div class="k">소득 기준(DSR) 최대 대출</div><div class="v">${won(Math.floor(d.amount / 100) * 100)}</div><div class="k">심사용 금리 ${d.stress.toFixed(2)}% 적용</div></div>
        <div class="stat"><div class="k">살 수 있는 최대 집값 (전용 ${area}㎡ 기준)</div><div class="v">약 ${won(mp)}</div><div class="k">은행 대출 ${won(ex.maxLoan)}${p.corp ? ` · 사내대출 ${won(p.corp)}` : ""} · 부대비용 ${won(ex.costs)}</div></div>
        <div class="stat"><div class="k">예상 월 상환액 (원리금균등)</div><div class="v">${won(Math.round(ex.monthly))}</div><div class="k">${p.corp ? `은행 ${won(Math.round(ex.bankMonthly))}(${p.term}년) + 사내 ${won(Math.round(ex.corpMonthly))}(${p.corpTerm}년 ${p.corpRate}%) · ` : ""}월 소득의 ${Math.round(ex.monthlyRatio * 100)}%</div></div>`;
      $("calcHint").textContent = `최대 약 ${won(mp)} · 월 ${won(Math.round(ex.monthly))} 상환`;
    }
    const R = window.RULES;
    $("calcNote").innerHTML = `
      예상 금리 = ${esc(RATE.source)} ${esc(RATE.ym)} 평균 ${RATE.base.toFixed(2)}% + 직접 입력한 가감. 실제 금리는 은행·신용·우대조건에 따라 달라져요.<br>
      대출 한도 = ① LTV ${R.ltv.normal * 100}%(생애최초 ${R.ltv.firstHome * 100}%) ② 집값별 상한(15억 이하 6억 · 25억 이하 4억 · 초과 2억) ③ DSR ${R.dsr * 100}%(심사 때 금리에 스트레스 ${R.stressRate}%p × 변동 100% · 혼합 80% · 주기형 40% 가산) 중 가장 작은 값.<br>
      사내대출은 DSR(소득 기준 한도)에는 넣지 않고 매수 자금에 더하며, 이자·원금은 월 상환액에 포함해요(금리·기간을 비우면 ${R.corpDefault.rate}%·${R.corpDefault.term}년으로 계산). 필요 자기자금은 은행 대출을 최대로 받는다고 가정한 값이에요(여유가 있으면 덜 빌려 월 상환을 줄일 수 있어요). 부대비용 = 취득세·지방교육세(·85㎡ 초과 농특세) + 중개보수 상한(부가세 포함) + 기타 ${R.etcCostRate * 100}%. 서울 아파트는 토지거래허가구역이라 실거주 의무가 있어요. 입력값은 이 브라우저에만 저장돼요.`;
  }

  // ------------------------------------------------ 나만의 점수
  const WEIGHTS = [
    ["price", "가격(쌀수록)", 3], ["work", "여의도역 거리", 3], ["walk", "지하철역 도보", 3],
    ["hh", "세대수", 2], ["age", "신축", 2], ["pk", "주차", 1], ["deal", "거래량", 2],
  ];
  const LEVEL = ["안 봄", "조금", "보통", "중요", "매우", "최우선"];
  const savedW = store.get("weights") || {};
  $("wGrid").innerHTML = WEIGHTS.map(([k, label, d]) =>
    `<label class="w-item"><span class="w-head"><span>${label}</span><b id="wv_${k}"></b></span><input type="range" min="0" max="5" step="1" id="w_${k}" value="${savedW[k] ?? d}"></label>`).join("");
  const weights = () => Object.fromEntries(WEIGHTS.map(([k]) => [k, +$("w_" + k).value]));
  const showW = () => WEIGHTS.forEach(([k]) => { $("wv_" + k).textContent = LEVEL[+$("w_" + k).value]; });
  showW();
  WEIGHTS.forEach(([k]) => $("w_" + k).addEventListener("input", () => {
    store.set("weights", weights()); showW(); if ($("sort").value !== "score") { $("sort").value = "score"; saveF(); }
    shown = PAGE; render();
  }));
  if (Object.keys(savedW).length) $("scoreBox").open = true;

  const lin = (v, best, worst) => v == null ? null : Math.max(0, Math.min(100, (v - worst) / (best - worst) * 100));
  function scoreAll(list) {
    const w = weights();
    const prices = list.map((x) => x.price).sort((a, b) => a - b);
    const rank = (p) => {                       // 가격 백분위(싼 쪽이 100)
      let lo = 0, hi = prices.length;
      while (lo < hi) { const m = (lo + hi) >> 1; prices[m] < p ? (lo = m + 1) : (hi = m); }
      return prices.length > 1 ? 100 - lo / (prices.length - 1) * 100 : 100;
    };
    const year = new Date(META.generatedAt).getFullYear();
    for (const it of list) {
      const part = {
        price: rank(it.price),
        work: lin(it.wk, 3, 20),
        walk: lin(it.walk, 5, 20),
        hh: it.hh ? lin(Math.log10(it.hh), Math.log10(3000), 2) : 0,   // 세대수 정보 없음 = 대부분 150세대 미만 소규모 → 0점
        age: it.b ? lin(year - it.b, 5, 35) : null,
        pk: lin(it.pk, 1.5, 0.5),
        deal: lin(it.n3, 10, 1),                // 신고 완료된 3개월(30~120일 전) 매매 1건 0점 · 10건 이상 100점
      };
      let sum = 0, ws = 0;
      for (const [k, v] of Object.entries(part)) if (v != null && w[k]) { sum += v * w[k]; ws += w[k]; }
      it.part = part;
      it.sc = ws ? Math.round(sum / ws) : null;
    }
  }

  // ------------------------------------------------ 데이터 기준 표시
  function renderFresh() {
    const m = META, box = $("fresh");
    const gen = new Date(m.generatedAt);
    const max = Math.max(...m.months.map((x) => x.trade), 1);
    const ym = (d) => `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, "0")}`;
    const partialSet = new Set([ym(gen), ym(new Date(gen.getFullYear(), gen.getMonth() - 1, 1))]);
    const bars = m.months.map((x) => {
      const partial = partialSet.has(x.ym);
      return `<div class="bar${partial ? " partial" : ""}" title="${x.ym.slice(0,4)}년 ${+x.ym.slice(4)}월 매매 ${x.trade.toLocaleString()}건${partial ? " (신고 진행 중)" : ""}">
        <i style="height:${Math.max(3, x.trade / max * 40)}px"></i>${+x.ym.slice(4)}월</div>`;
    }).join("");
    const s = m.stats;
    box.innerHTML = `
      <div class="facts">
        <div><div class="k">데이터 수집</div><div class="v">${gen.toLocaleString("ko-KR", {month:"long", day:"numeric", hour:"2-digit", minute:"2-digit"})}</div></div>
        <div><div class="k">가장 최근 계약일</div><div class="v">${m.latestDeal}</div></div>
        <div><div class="k">매매 신고</div><div class="v">${s.tradeUsed.toLocaleString()}건</div></div>
        <div><div class="k">해제 제외 / 직거래</div><div class="v">${s.cancelled.toLocaleString()}건 / ${s.direct.toLocaleString()}건</div></div>
      </div>
      <div class="bars" aria-label="월별 매매 신고 건수">${bars}</div>
      <div class="note">실거래는 계약 후 30일 안에 신고돼서, 빗금 친 최근 두 달은 아직 신고가 덜 들어온 상태예요. 표시 가격은 실제 계약가이고 지금 매물의 호가가 아니에요.${m.failures.length ? ` · 일부 수집 실패 ${m.failures.length}건` : ""}</div>`;
    box.hidden = false;
  }

  // ------------------------------------------------ 구 선택
  function renderGu() {
    $("gu").innerHTML = GUS.map((g) => `<button type="button" aria-pressed="${selGu.has(g)}" data-g="${g}">${g}</button>`).join("");
    $("guSummary").textContent = `구 선택: ${!selGu.size || selGu.size === GUS.length ? "서울 전체" : [...selGu].join(", ")} ▾`;
  }
  $("guAll").addEventListener("click", () => { GUS.forEach((g) => selGu.add(g)); store.set("gu", [...selGu]); renderGu(); shown = PAGE; render(); });
  $("guNone").addEventListener("click", () => { selGu.clear(); store.set("gu", []); renderGu(); shown = PAGE; render(); });
  $("gu").addEventListener("click", (e) => {
    const g = e.target.dataset.g; if (!g) return;
    selGu.has(g) ? selGu.delete(g) : selGu.add(g);
    store.set("gu", [...selGu]); renderGu(); shown = PAGE; render();
  });

  // ------------------------------------------------ 필터
  const FIELDS = ["q","pmin","pmax","amin","amax","bmin","hmin","wmax","kmax","cmin","sort","direct","affordable","pbasis"];
  const saved = store.get("filters") || {};
  if (!saved.fv) { saved.hmin = saved.hmin || "300"; }   // 기본: 300세대 미만·세대수 정보 없는 단지 숨김
  FIELDS.forEach((f) => {
    const el = $(f);
    if (saved[f] != null) el.type === "checkbox" ? (el.checked = saved[f]) : (el.value = saved[f]);
    el.addEventListener("input", () => { shown = PAGE; saveF(); if (f === "direct" || f === "pbasis") compute(); render(); });
  });
  function saveF(){ const o = { fv: 2 }; FIELDS.forEach((f) => { const e = $(f); o[f] = e.type === "checkbox" ? e.checked : e.value; }); store.set("filters", o); }
  $("reset").addEventListener("click", () => {
    FIELDS.forEach((f) => { const e = $(f); e.type === "checkbox" ? (e.checked = false) : (e.value = ""); });
    $("cmin").value = "1"; $("hmin").value = "300"; $("sort").value = "score"; $("pbasis").value = "adj";
    selGu.clear(); store.set("gu", []); renderGu(); saveF(); compute(); shown = PAGE; render();
  });

  const numv = (id) => { const v = parseFloat($(id).value); return Number.isFinite(v) ? v : null; };

  function filtered() {
    const q = $("q").value.trim().replace(/\s+/g, "");
    const pmin = numv("pmin"), pmax = numv("pmax"), amin = numv("amin"), amax = numv("amax"),
      bmin = numv("bmin"), hmin = numv("hmin"), wmax = numv("wmax"), kmax = numv("kmax"), cmin = numv("cmin") ?? 0, aff = $("affordable").checked;
    const out = ROWS.filter((it) => {
      if (selGu.size && !selGu.has(it.g)) return false;
      if (q && !(it.n + (it.kn || "") + it.d).replace(/\s+/g, "").includes(q)) return false;
      if (pmin != null && it.price < pmin * 10000) return false;
      if (pmax != null && it.price > pmax * 10000) return false;
      if (amin != null && it.a < amin) return false;
      if (amax != null && it.a > amax) return false;
      if (bmin != null && (it.b ?? 0) < bmin) return false;
      if (hmin != null && (it.hh ?? 0) < hmin) return false;
      if (wmax != null && (it.walk == null || it.walk > wmax)) return false;
      if (kmax != null && (it.wk == null || it.wk > kmax)) return false;
      if (Math.max(it.n3, it.c3) < cmin) return false;   // 신고 완료 구간 또는 최근 3개월 중 많은 쪽
      if (aff && it.L && !it.L.ok) return false;
      return true;
    });
    scoreAll(out);
    const nz = (v, d) => (v == null || Number.isNaN(v) ? d : v);
    const cmp = {
      score: (a, b) => nz(b.sc, -1) - nz(a.sc, -1),
      s3a: (a, b) => a.price - b.price,
      s3d: (a, b) => b.price - a.price,
      needa: (a, b) => nz(a.L?.needCash, a.price) - nz(b.L?.needCash, b.price),  // 대출 최대 기준
      hhd: (a, b) => nz(b.hh, -1) - nz(a.hh, -1),
      walka: (a, b) => nz(a.walk, 1e9) - nz(b.walk, 1e9),
      worka: (a, b) => nz(a.wk, 1e9) - nz(b.wk, 1e9),
      c3d: (a, b) => b.n3 - a.n3 || b.c6 - a.c6,
      lastd: (a, b) => b.ts[0][0].localeCompare(a.ts[0][0]),
      trendd: (a, b) => nz(b.tr, -1e9) - nz(a.tr, -1e9),
      trenda: (a, b) => nz(a.tr, 1e9) - nz(b.tr, 1e9),
      jrd: (a, b) => nz(b.jr, -1) - nz(a.jr, -1),
      ppa: (a, b) => a.price / a.a - b.price / b.a,
    }[$("sort").value] || (() => 0);
    return out.sort(cmp);
  }

  // ------------------------------------------------ 카드
  const BIND = { ltv: "LTV", cap: "집값별 상한", dsr: "소득(DSR)" };
  function loanBox(it) {
    const L = it.L; if (!L) return "";
    const head = L.ok
      ? `<span class="verdict">매수 가능</span> · 자기자금 ${won(L.margin)} 여유`
      : `<span class="verdict">자기자금 ${won(-L.margin)} 부족</span>`;
    return `<div class="loan ${L.ok ? "ok" : "no"}">${head}${L.policy ? '<span class="tag blue">정책대출 검토 대상</span>' : ""}
      <div class="sub">최대 대출 ${won(L.maxLoan)}(${BIND[L.bind]} 기준) · 부대비용 ${won(L.costs)} · 필요 자금 ${won(L.needCash)}
      · 예상 월 상환 <b>${won(Math.round(L.monthly))}</b>${L.corpMonthly ? ` (은행 ${won(Math.round(L.bankMonthly))} + 사내 ${won(Math.round(L.corpMonthly))})` : ""}${L.monthlyRatio != null ? ` · 월소득의 ${Math.round(L.monthlyRatio * 100)}%` : ""}</div></div>`;
  }

  // 지도 검색용 이름: 국토부 신고명과 지도에 쓰이는 이름이 다를 때가 많아 K-apt 단지명을 우선 사용
  const cleanName = (n) => (n || "").replace(/\(.*?\)/g, "").replace(/\s*아파트$/, "").trim();
  const sameName = (a, b) => cleanName(a).replace(/\s/g, "") === cleanName(b).replace(/\s/g, "");
  const mapName = (it) => cleanName(it.kn || it.n);
  const altName = (it) => it.kn && !sameName(it.kn, it.n) ? cleanName(it.kn) : null;

  function scoreTip(it) {
    const names = Object.fromEntries(WEIGHTS.map(([k, l]) => [k, l]));
    return Object.entries(it.part || {}).map(([k, v]) => `${names[k]} ${v == null ? "정보 없음" : Math.round(v) + "점"}`).join(" · ") + " (누르면 산정 내역)";
  }

  // 점수 산정 내역: 항목별 실제 값 → 항목 점수 → 중요도 → 총점에 기여한 점수
  const openScore = new Set();
  function scoreDetail(it) {
    const w = weights(), year = new Date(META.generatedAt).getFullYear();
    const val = {
      price: `${won(it.price)} <span class="muted">(현재 필터 ${lastCount.toLocaleString()}곳 중 저렴한 순 상위 ${Math.max(1, Math.round(100 - (it.part.price ?? 0)))}%)</span>`,
      work: it.wk != null ? `직선 ${it.wk.toFixed(1)}km` : null,
      walk: it.walk != null ? `${esc(it.sn || "")} 도보 약 ${it.walk}분` : null,
      hh: it.hh ? `${it.hh.toLocaleString()}세대` : "정보 없음(소규모로 보고 0점)",
      age: it.b ? `${it.b}년 준공 (${year - it.b}년차)` : null,
      pk: it.pk ? `세대당 ${it.pk}대` : null,
      deal: `${it.n3}건 (신고 완료 3개월)`,
    };
    const rule = {
      price: "가장 싸면 100 · 가장 비싸면 0", work: "3km 이내 100 · 20km 이상 0", walk: "5분 이내 100 · 20분 이상 0",
      hh: "3,000세대 이상 100 · 100세대 0", age: "5년차 이내 100 · 35년차 이상 0", pk: "1.5대 이상 100 · 0.5대 이하 0", deal: "10건 이상 100 · 1건 0",
    };
    let ws = 0;
    for (const [k] of WEIGHTS) if (it.part[k] != null && w[k]) ws += w[k];
    const rows = WEIGHTS.map(([k, label]) => {
      const v = it.part[k], wk = w[k];
      const used = v != null && wk;
      const contrib = used ? v * wk / ws : null;
      return `<tr class="${used ? "" : "off"}"><th>${label}</th><td>${val[k] ?? "정보 없음"}<div class="muted rule">${rule[k]}</div></td>
        <td>${v == null ? "–" : Math.round(v) + "점"}</td><td>${LEVEL[wk]}${wk ? ` (×${wk})` : ""}</td>
        <td><b>${used ? contrib.toFixed(1) : "제외"}</b>${used ? `<div class="cbar"><i style="width:${Math.min(100, contrib / (it.sc || 1) * 100)}%"></i></div>` : ""}</td></tr>`;
    }).join("");
    return `<table class="sc-table"><thead><tr><th>항목</th><th>이 단지</th><th>항목 점수</th><th>중요도</th><th>총점 기여</th></tr></thead><tbody>${rows}</tbody></table>
      <div class="muted sc-foot">총점 ${it.sc}점 = Σ(항목 점수 × 중요도) ÷ ${ws}(반영된 중요도 합) · 정보가 없거나 "안 봄"인 항목은 빼고 계산해요. 중요도는 위 "내 점수 기준"에서 바꿀 수 있어요.</div>`;
  }

  function card(it) {
    const trTxt = it.tr == null ? `<span class="muted">비교 불가</span>` :
      `<b class="${it.tr >= 0 ? "up" : "down"}">${it.tr >= 0 ? "▲" : "▼"} ${Math.abs(it.tr).toFixed(1)}%</b>`;
    const last = it.ts[0];
    const q = encodeURIComponent(`${it.d} ${mapName(it)}`);
    const rows = it.t.slice(0, 15).map(([d, p, f, dir]) =>
      `<tr class="${dir ? "dir" : ""}"><td>${d}</td><td>${won(p)}</td><td>${f}층</td><td>${dir ? "직거래" : ""}</td></tr>`).join("");
    const cx = [
      it.hh ? `${it.hh.toLocaleString()}세대` : null,
      it.dc ? `${it.dc}개동` : null,
      it.pk ? `세대당 주차 ${it.pk}대` : null,
      it.st ? `${esc(it.st)}${it.sw ? ` ${esc(it.sw)}` : ""}` : null,
      it.ht ? esc(it.ht) : null,
    ].filter(Boolean).join(" · ");
    const key = keyOf(it), on = cmp.has(key);
    return `<article class="card">
      <button type="button" class="cmp-btn${on ? " on" : ""}" data-key="${esc(key)}" aria-pressed="${on}">${on ? "✓ 비교함에 담김" : "+ 비교 담기"}</button>
      <div class="top">
        <div>
          <div class="name"><button type="button" class="name-btn" data-map="${esc(key)}" title="지도에서 위치 보기">${esc(it.n)}</button>${it.sc != null ? `<button type="button" class="score" data-score="${esc(key)}" aria-expanded="${openScore.has(key)}" title="${esc(scoreTip(it))}">${it.sc}점 ${openScore.has(key) ? "▴" : "▾"}</button>` : ""}</div>
          ${altName(it) ? `<div class="loc">지도상 이름: <b>${esc(altName(it))}</b></div>` : ""}
          <div class="loc">${esc(it.g)} ${esc(it.d)} · 전용 ${it.a}㎡ (${pyeong(it.a)}평)${it.b ? ` · ${it.b}년 준공` : ""}</div>
          ${cx ? `<div class="loc">${cx}</div>` : ""}
      ${it.sn || it.wk != null ? `<div class="loc">${it.sn ? `🚇 ${esc(it.sn)} 도보 약 ${it.walk}분(${it.sm.toLocaleString()}m)` : ""}${it.sn && it.wk != null ? " · " : ""}${it.wk != null ? `${esc(window.RULES.work.name)}까지 직선 ${it.wk.toFixed(1)}km` : ""}</div>` : ""}
        </div>
        <div class="price">
          <div class="big">${won(it.price)}</div>
          ${it.price === it.adj && it.adj ? `<div class="sm">오늘 환산(추정) ${it.adjPct >= 0 ? "+" : ""}${it.adjPct.toFixed(1)}% · 실거래 ${won(it.raw)}</div>` : ""}
          <div class="sm">${it.s3 != null ? `최근 3개월 중간값 · ${it.c3}건${it.c3 > 1 ? ` (${won(it.lo)}~${won(it.hi)})` : ""}` : `6개월 중간값 · ${it.c6}건`}
          ${it.c3 === 1 ? '<span class="tag">거래 1건</span>' : ""}</div>
        </div>
      </div>
      ${it.sc != null && openScore.has(key) ? `<div class="sc-detail">${scoreDetail(it)}</div>` : ""}
      <div class="metrics">
        <span>최근 거래 <b>${last[0]} · ${won(last[1])} · ${last[2]}층</b>${last[3] ? ' <span class="tag">직거래</span>' : ""}</span>
        <span>직전 3개월 대비 ${trTxt}</span>
        <span>전세 <b>${won(it.j)}</b>${it.j ? ` <span class="muted">(${it.jf ? `6개월 ${it.jc6}건` : `${it.jc3}건`})</span>` : ""}</span>
        <span>전세가율 <b>${it.jr != null ? it.jr + "%" : "–"}</b></span>
        <span>㎡당 <b>${won(Math.round(it.price / it.a))}</b></span>
      </div>
      ${loanBox(it)}
      <details><summary>최근 거래 ${it.t.length}건 보기${it.nd ? ` (직거래 ${it.nd}건 포함)` : ""}</summary>
        <table><thead><tr><th>계약일</th><th>금액</th><th>층</th><th></th></tr></thead><tbody>${rows}</tbody></table>
      </details>
      <div class="links">
        ${it.lat ? `<a href="#map" class="map-link" data-map="${esc(key)}">📍 지도에서 보기</a>` : ""}
        ${it.lat ? `<a href="https://map.kakao.com/link/by/traffic/${encodeURIComponent(it.n.replace(/[,/]/g, " "))},${it.lat},${it.lng}/${encodeURIComponent(window.RULES.work.name)},${window.RULES.work.lat},${window.RULES.work.lng}" target="_blank" rel="noopener"><b>${esc(window.RULES.work.name)}까지 대중교통 길찾기</b></a>` : ""}
        <a href="https://map.naver.com/p/search/${encodeURIComponent(mapName(it))}" target="_blank" rel="noopener">네이버지도</a>${it.jb?.[0] ? `<a href="https://map.naver.com/p/search/${encodeURIComponent(`서울 ${it.g} ${it.d} ${it.jb[0]}`)}" target="_blank" rel="noopener" title="이름으로 안 나올 때: 지번 주소로 찾기">(주소로)</a>` : ""}
        <a href="https://m.land.naver.com/search/result/${q}" target="_blank" rel="noopener">네이버부동산 호가</a>
        <a href="https://kbland.kr/" target="_blank" rel="noopener">KB부동산</a>
        <a href="https://rt.molit.go.kr/" target="_blank" rel="noopener">국토부 실거래</a>
      </div>
    </article>`;
  }

  // ------------------------------------------------ 단지 비교
  const CMP_MAX = 4;
  const keyOf = (it) => `${it.g}|${it.d}|${it.n}|${it.a}`;
  const cmp = new Set(store.get("compare") || []);
  const saveCmp = () => store.set("compare", [...cmp]);

  function toggleCmp(k) {
    if (cmp.has(k)) cmp.delete(k);
    else if (cmp.size >= CMP_MAX) { renderCmpBar(); $("cmpBar").hidden = false; alertBar(`비교는 최대 ${CMP_MAX}곳까지 담을 수 있어요`); return false; }
    else cmp.add(k);
    saveCmp(); render(); return true;
  }
  $("list").addEventListener("click", (e) => {
    const b = e.target.closest(".cmp-btn");
    if (b) { toggleCmp(b.dataset.key); return; }
    const sb = e.target.closest("[data-score]");
    if (sb) { const k = sb.dataset.score; openScore.has(k) ? openScore.delete(k) : openScore.add(k); render(); return; }
    const mb = e.target.closest("[data-map]");
    if (mb) { e.preventDefault(); focusOnMap(mb.dataset.map); }
  });
  function alertBar(msg) { const n = $("cmpMsg"); n.textContent = msg; setTimeout(() => { n.textContent = ""; }, 2500); }

  function renderCmpBar() {
    const bar = $("cmpBar");
    bar.hidden = cmp.size === 0;
    $("cmpCount").textContent = `비교함 ${cmp.size}/${CMP_MAX}`;
    $("cmpOpen").disabled = cmp.size < 2;
  }
  $("cmpClear").addEventListener("click", () => { cmp.clear(); saveCmp(); render(); });
  $("cmpClose").addEventListener("click", () => { $("cmpModal").hidden = true; document.body.style.overflow = ""; });
  $("cmpModal").addEventListener("click", (e) => { if (e.target.id === "cmpModal") $("cmpClose").click(); });
  document.addEventListener("keydown", (e) => { if (e.key === "Escape" && !$("cmpModal").hidden) $("cmpClose").click(); });
  $("cmpOpen").addEventListener("click", openCompare);
  $("cmpBody").addEventListener("click", (e) => {
    const b = e.target.closest("[data-remove]"); if (!b) return;
    cmp.delete(b.dataset.remove); saveCmp(); render();
    cmp.size >= 2 ? openCompare() : $("cmpClose").click();
  });

  function openCompare() {
    const list = filtered();                         // 점수 계산(가격 점수는 현재 필터 기준)
    const items = [...cmp].map((k) => ROWS.find((r) => keyOf(r) === k)).filter(Boolean);
    const missing = items.filter((it) => !list.includes(it));
    if (missing.length) scoreAll(list.concat(missing));
    const W = window.RULES.work.name, year = new Date(META.generatedAt).getFullYear();
    // [행 이름, 값 함수, 표시 함수, 좋은 방향(+1 클수록, -1 작을수록, 0 비교 안 함)]
    const rows = [
      ["내 점수", (x) => x.sc, (v) => v == null ? "–" : `<b>${v}점</b>`, 1],
      ...WEIGHTS.map(([k, l]) => [`└ ${l}`, (x) => x.part?.[k], (v) => v == null ? "정보 없음" : `${Math.round(v)}점`, 1]),
      [$("pbasis").value !== "raw" && IDX ? "가격(오늘 환산 추정)" : "가격(최근 3개월 중간값)", (x) => x.price, won, -1],
      ["실거래 중간값", (x) => x.raw, won, 0],
      ["㎡당 가격", (x) => Math.round(x.price / x.a), won, -1],
      ["전용면적", (x) => x.a, (v) => `${v}㎡ (${pyeong(v)}평)`, 0],
      ["준공", (x) => x.b, (v) => v ? `${v}년 (${year - v}년차)` : "–", 1],
      ["세대수", (x) => x.hh, (v) => v ? `${v.toLocaleString()}세대` : "–", 1],
      ["동수", (x) => x.dc, (v) => v ? `${v}개동` : "–", 0],
      ["세대당 주차", (x) => x.pk, (v) => v ? `${v}대` : "–", 1],
      ["난방", (x) => x.ht, (v) => v ? esc(v) : "–", 0],
      ["가까운 지하철역", (x) => x.walk, (v, x) => x.sn ? `${esc(x.sn)} 도보 약 ${v}분` : "–", -1],
      [`${W}까지 직선거리`, (x) => x.wk, (v) => v != null ? `${v.toFixed(1)}km` : "–", -1],
      ["최근 거래", (x) => x.ts[0][0], (v, x) => `${v}<br><span class="muted">${won(x.ts[0][1])} · ${x.ts[0][2]}층</span>`, 0],
      ["거래 건수(신고 완료 3개월)", (x) => x.n3, (v) => `${v}건`, 1],
      ["직전 3개월 대비", (x) => x.tr, (v) => v == null ? "–" : `<span class="${v >= 0 ? "up" : "down"}">${v >= 0 ? "▲" : "▼"} ${Math.abs(v).toFixed(1)}%</span>`, 0],
      ["전세 중간값", (x) => x.j, won, 0],
      ["전세가율", (x) => x.jr, (v) => v != null ? `${v}%` : "–", 0],
    ];
    if (profile()) rows.push(
      ["매수 가능 여부", (x) => x.L?.margin, (v) => v == null ? "–" : v >= 0 ? `<span class="okc">가능 · ${won(v)} 여유</span>` : `<span class="noc">${won(-v)} 부족</span>`, 1],
      ["필요 자금(자기자금+사내대출)", (x) => x.L?.needCash, won, -1],
      ["예상 월 상환액", (x) => x.L?.monthly, (v) => v == null ? "–" : won(Math.round(v)), -1],
    );
    const head = `<tr><th></th>${items.map((x) => `<th><div class="cmp-name">${esc(x.n)}</div><div class="muted">${esc(x.g)} ${esc(x.d)} · ${x.a}㎡</div>
      <button type="button" class="link-btn" data-remove="${esc(keyOf(x))}">빼기</button></th>`).join("")}</tr>`;
    const body = rows.map(([label, get, fmt, dir]) => {
      const vals = items.map(get);
      const nums = vals.filter((v) => typeof v === "number");
      const best = dir && nums.length > 1 ? (dir > 0 ? Math.max(...nums) : Math.min(...nums)) : null;
      const allSame = nums.length > 1 && nums.every((v) => v === nums[0]);
      return `<tr class="${label.startsWith("└") ? "sub" : ""}"><th>${label}</th>${items.map((x, i) =>
        `<td class="${best != null && !allSame && vals[i] === best ? "best" : ""}">${fmt(vals[i], x)}</td>`).join("")}</tr>`;
    }).join("");
    $("cmpBody").innerHTML = `<table class="cmp-table"><thead>${head}</thead><tbody>${body}</tbody></table>`;
    $("cmpModal").hidden = false;
    document.body.style.overflow = "hidden";
  }

  // ------------------------------------------------ 지도
  let map = null, layer = null, lastSig = "", lastKeys = "", lastCount = 0;
  const markerOf = new Map();   // 단지·평형 키 → 지도 원
  function focusOnMap(key) {
    if (!$("mapBox").open) { $("mapBox").open = true; }
    setTimeout(() => {
      ensureMap(); if (!map) return;
      map.invalidateSize(); render();
      const m = markerOf.get(key); if (!m) return;
      // 위에 붙어 있는 필터 패널에 가리지 않도록 그 높이만큼 띄워서 스크롤
      const f = document.querySelector(".filters");
      const stickyH = f && getComputedStyle(f).position === "sticky" ? f.getBoundingClientRect().height : 0;
      const top = $("map").getBoundingClientRect().top + window.scrollY - stickyH - 12;
      window.scrollTo({ top: Math.max(0, top), behavior: "smooth" });
      map.setView(m.getLatLng(), Math.max(map.getZoom(), 16), { animate: true });
      setTimeout(() => m.openPopup(), 350);
    }, 80);
  }
  const W = window.RULES.work;
  function ensureMap() {
    if (map || !window.L || !$("mapBox").open) return map;
    map = L.map("map", { preferCanvas: true, scrollWheelZoom: true }).setView([37.5565, 126.99], 11);
    L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
      maxZoom: 19, attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
    }).addTo(map);
    L.marker([W.lat, W.lng], { title: W.name }).addTo(map).bindTooltip(`🏢 ${W.name}`, { permanent: false });
    layer = L.layerGroup().addTo(map);
    map.on("zoomend", () => layer.eachLayer((m) => m.setRadius(m.options.baseR * zoomScale())));
    map.on("moveend", () => { if ($("inView").checked) { shown = PAGE; render(); } });
    map.getContainer().addEventListener("click", (e) => {
      const b = e.target.closest(".pop-cmp"); if (!b) return;
      if (toggleCmp(b.dataset.key) !== false) { const on = cmp.has(b.dataset.key); b.classList.toggle("on", on); b.textContent = on ? "✓ 담김" : "+ 비교"; }
    });
    return map;
  }
  $("mapBox").addEventListener("toggle", () => { if ($("mapBox").open) { lastSig = ""; ensureMap(); setTimeout(() => { map && map.invalidateSize(); render(); }, 50); } });

  const zoomScale = () => { const z = map ? map.getZoom() : 12; return z >= 15 ? 1.2 : z >= 14 ? 1 : z >= 13 ? 0.8 : z >= 12 ? 0.6 : 0.45; };
  function colorOf(it) {
    if (it.L) return it.L.ok ? "#11795a" : "#d1342f";
    if (it.sc == null) return "#1f5eff";
    return it.sc >= 70 ? "#1f5eff" : it.sc >= 50 ? "#6f9bff" : "#a9bff5";
  }
  function updateMap(base) {
    if (!ensureMap()) return;
    const hasL = !!profile();
    const sig = hasL + "|" + base.length + "|" + base.slice(0, 3000).map((x) => keyOf(x) + (x.sc ?? "") + (x.L?.ok ?? "")).join(",");
    if (sig === lastSig) return;
    const keys = base.map(keyOf).sort().join(",");      // 정렬·점수만 바뀐 경우엔 지도 범위를 그대로 둠
    const filtersChanged = keys !== lastKeys;
    lastSig = sig; lastKeys = keys;
    layer.clearLayers(); markerOf.clear();
    const groups = new Map();
    for (const it of base) {
      if (!it.lat) continue;
      const k = it.lat.toFixed(5) + "," + it.lng.toFixed(5);
      (groups.get(k) || groups.set(k, []).get(k)).push(it);
    }
    const pts = [];
    for (const items of groups.values()) {
      items.sort((a, b) => a.a - b.a);
      const best = items.reduce((m, x) => (x.sc ?? -1) > (m.sc ?? -1) ? x : m, items[0]);
      const anyOk = items.some((x) => x.L?.ok);
      const col = hasL ? (anyOk ? "#11795a" : "#d1342f") : colorOf(best);
      const r = best.hh ? Math.max(5, Math.min(11, 3 + Math.log10(best.hh) * 2.3)) : 5;
      const m = L.circleMarker([best.lat, best.lng], { radius: r * zoomScale(), baseR: r, color: "#fff", weight: 1.5, fillColor: col, fillOpacity: 0.88 });
      m.bindTooltip(`${best.n} · ${won(best.price)}${best.sc != null ? ` · ${best.sc}점` : ""}`, { direction: "top" });
      m.bindPopup(() => {
        const rows = items.map((x) => {
          const k = keyOf(x), on = cmp.has(k);
          const verdict = x.L ? (x.L.ok ? ` · <span style="color:#11795a">가능</span>` : ` · <span style="color:#d1342f">${won(-x.L.margin)} 부족</span>`) : "";
          return `<div class="pop-row"><span>${x.a}㎡ · <b>${won(x.price)}</b>${x.sc != null ? ` · ${x.sc}점` : ""}${verdict}</span>
            <button type="button" class="pop-cmp${on ? " on" : ""}" data-key="${esc(k)}">${on ? "✓ 담김" : "+ 비교"}</button></div>`;
        }).join("");
        const info = [best.hh ? `${best.hh.toLocaleString()}세대` : "", best.b ? `${best.b}년` : "", best.sn ? `${esc(best.sn)} 도보 ${best.walk}분` : ""].filter(Boolean).join(" · ");
        return `<div class="pop-name">${esc(best.n)}${altName(best) ? ` <span style="font-weight:500;color:#5b6474">(${esc(altName(best))})</span>` : ""}</div><div style="color:#5b6474">${esc(best.g)} ${esc(best.d)}${info ? " · " + info : ""}</div>${rows}
          <div style="margin-top:6px"><a target="_blank" rel="noopener" href="https://map.kakao.com/link/by/traffic/${encodeURIComponent(best.n.replace(/[,/]/g, " "))},${best.lat},${best.lng}/${encodeURIComponent(W.name)},${W.lat},${W.lng}">${esc(W.name)}까지 길찾기</a>
          · <a target="_blank" rel="noopener" href="https://map.naver.com/p/search/${encodeURIComponent(mapName(best))}">네이버지도</a>${best.jb?.[0] ? ` <a target="_blank" rel="noopener" href="https://map.naver.com/p/search/${encodeURIComponent(`서울 ${best.g} ${best.d} ${best.jb[0]}`)}">(주소로)</a>` : ""}</div>`;
      }, { maxWidth: Math.min(300, map.getSize().x - 60), minWidth: Math.min(200, map.getSize().x - 60), autoPanPadding: [10, 10] });
      m.addTo(layer);
      for (const x of items) markerOf.set(keyOf(x), m);
      pts.push([best.lat, best.lng]);
    }
    $("mapHint").textContent = `단지 ${groups.size.toLocaleString()}곳 표시 중`;
    $("mapLegend").innerHTML = hasL
      ? `<span><i style="background:#11795a"></i>매수 가능</span><span><i style="background:#d1342f"></i>자금 부족</span><span>원 크기 = 세대수</span>`
      : `<span><i style="background:#1f5eff"></i>70점 이상</span><span><i style="background:#6f9bff"></i>50~69점</span><span><i style="background:#a9bff5"></i>50점 미만</span><span>원 크기 = 세대수</span>`;
    if (filtersChanged && pts.length && !$("inView").checked) map.fitBounds(pts, { padding: [24, 24], maxZoom: 15 });
  }
  $("inView").addEventListener("input", () => { store.set("inView", $("inView").checked); shown = PAGE; render(); });
  try { $("inView").checked = !!store.get("inView"); } catch {}

  function render() {
    if (!META) return;
    renderCmpBar();
    const base = filtered();
    lastCount = base.length;
    updateMap(base);
    const bounds = map && $("inView").checked && $("mapBox").open ? map.getBounds() : null;
    const list = bounds ? base.filter((x) => x.lat && bounds.contains([x.lat, x.lng])) : base;
    const okN = list.filter((x) => x.L?.ok).length;
    $("count").textContent = `${bounds ? "지도 영역 안" : "조건에 맞는"} 단지·평형 ${list.length.toLocaleString()}개` +
      (list[0]?.L !== undefined && profile() ? ` · 그중 매수 가능 ${okN.toLocaleString()}개` : "");
    $("list").innerHTML = list.length ? list.slice(0, shown).map(card).join("") :
      `<div class="empty">조건에 맞는 단지가 없어요. 필터를 조금 넓혀 보세요.</div>`;
    $("more").hidden = list.length <= shown;
  }
  $("more").addEventListener("click", () => { shown += PAGE; render(); });

  // ------------------------------------------------ 시작
  $("workLabel").textContent = window.RULES.work.name;
  renderGu();
  renderCalc();
  Promise.all([
    fetch("data/summary.json", { cache: "no-cache" }).then((r) => { if (!r.ok) throw new Error(r.status); return r.json(); }),
    fetch("data/rate.json", { cache: "no-cache" }).then((r) => (r.ok ? r.json() : null)).catch(() => null),
    fetch("data/index.json", { cache: "no-cache" }).then((r) => (r.ok ? r.json() : null)).catch(() => null),
  ]).then(([j, rate, idx]) => {
    if (rate && rate.base) RATE = rate;
    if (idx && idx.series) IDX = idx;
    META = j.meta; RAW = j.items;
    renderFresh(); compute(); renderCalc(); render();
  }).catch(() => {
    $("list").innerHTML = `<div class="empty">아직 데이터가 없어요.<br>GitHub 저장소의 Actions 탭에서 ‘실거래 데이터 업데이트’를 한 번 실행하면 몇 분 뒤 채워져요.</div>`;
  });
})();
