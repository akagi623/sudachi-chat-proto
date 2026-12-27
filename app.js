// ---------- State ----------
let state = null;
let snapshotBeforeStep = null;
let isBusy = false;

const els = {
  phoneFrame: document.getElementById("phoneFrame"),
  statusClock: document.getElementById("statusClock"),
  statusDate: document.getElementById("statusDate"),
  headerSub: document.getElementById("headerSub"),
  btnMute: document.getElementById("btnMute"),
  valMoney: document.getElementById("valMoney"),
  valMental: document.getElementById("valMental"),
  barMental: document.getElementById("barMental"),
  valHousing: document.getElementById("valHousing"),
  valBond: document.getElementById("valBond"),
  barBond: document.getElementById("barBond"),
  stepEpLabel: document.getElementById("stepEpLabel"),
  stepNameLabel: document.getElementById("stepNameLabel"),
  chatLog: document.getElementById("chatLog"),
  typingBar: document.getElementById("typingBar"),
  typingText: document.getElementById("typingText"),
  choicesHint: document.getElementById("choicesHint"),
  choicesList: document.getElementById("choicesList"),
  titleScreen: document.getElementById("titleScreen"),
  badEndScreen: document.getElementById("badEndScreen"),
  badEndTag: document.getElementById("badEndTag"),
  badEndTitle: document.getElementById("badEndTitle"),
  badEndDesc: document.getElementById("badEndDesc"),
  badEndHint: document.getElementById("badEndHint"),
  resultScreen: document.getElementById("resultScreen"),
  resultTag: document.getElementById("resultTag"),
  resultRank: document.getElementById("resultRank"),
  resultType: document.getElementById("resultType"),
  resultScoreText: document.getElementById("resultScoreText"),
  resultSummary: document.getElementById("resultSummary"),
  radarWrap: document.getElementById("radarWrap"),
  axisScores: document.getElementById("axisScores"),
  knowledgeList: document.getElementById("knowledgeList"),
  // Side panel
  sideChapter: document.getElementById("sideChapter"),
  sideStep: document.getElementById("sideStep"),
  sideMood: document.getElementById("sideMood"),
  sideBgm: document.getElementById("sideBgm"),
  sideRetries: document.getElementById("sideRetries"),
  sideEvidence: document.getElementById("sideEvidence"),
  sideScores: document.getElementById("sideScores")
};

function createInitialState(startEp = 0, singleEpMode = false) {
  return {
    epIndex: startEp,
    stepIndex: 0,
    singleEpMode,
    money: 42000,
    mental: 78,
    bond: 75,
    housing: "社員寮",
    retries: 0,
    unlockedKnowledge: [],
    axisSamples: { money: [], system: [], career: [], housing: [], sos: [] }
  };
}

function clamp(v, min, max) {
  return Math.max(min, Math.min(max, v));
}

function wait(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

function setBgm(filename, label) {
  els.sideBgm.textContent = label;
  window.midiAudio.playBgm(filename, true);
}

function getMood() {
  if (state.mental <= 28 || state.bond <= 28 || state.money < 0) return "danger";
  if (state.mental <= 55 || state.bond <= 52 || state.money < 15000) return "tense";
  return "calm";
}

function getAxisAverages() {
  const res = {};
  for (const ax of AXES) {
    const arr = state.axisSamples[ax.key];
    res[ax.key] = arr.length ? Math.round(arr.reduce((a, b) => a + b, 0) / arr.length) : 50;
  }
  return res;
}

function updateUI() {
  const mood = getMood();
  els.phoneFrame.setAttribute("data-mood", mood);

  els.valMoney.textContent = `¥${state.money.toLocaleString()}`;
  els.valMoney.className = "stat-val" + (state.money < 5000 ? " danger" : state.money < 20000 ? " warn" : "");

  els.valMental.textContent = String(state.mental);
  els.valMental.className = "stat-val" + (state.mental <= 30 ? " danger" : state.mental <= 55 ? " warn" : "");
  els.barMental.style.width = `${state.mental}%`;
  els.barMental.className = "mini-fill" + (state.mental <= 30 ? " low" : "");

  els.valHousing.textContent = state.housing;
  els.valHousing.className = "stat-val" + (state.housing.includes("ネカフェ") ? " danger" : "");

  els.valBond.textContent = String(state.bond);
  els.barBond.style.width = `${state.bond}%`;
  els.barBond.className = "mini-fill teal" + (state.bond <= 30 ? " low" : "");

  const moodMap = {
    calm: "穏やか（通常）",
    tense: "やや切迫（疲れ・不安）",
    danger: "危険水域（孤立・限界寸前）"
  };
  els.sideMood.textContent = moodMap[mood];
  els.sideRetries.textContent = `${state.retries}回`;

  const avgs = getAxisAverages();
  els.sideScores.innerHTML = AXES.map(ax => {
    const hasVal = state.axisSamples[ax.key].length > 0;
    const v = hasVal ? avgs[ax.key] : 0;
    return `
      <div class="side-score-row">
        <span>${ax.label}</span>
        <div class="side-score-bar"><i style="width:${v}%"></i></div>
        <strong>${hasVal ? v : "--"}</strong>
      </div>
    `;
  }).join("");
}

function scrollChatBottom() {
  els.chatLog.scrollTop = els.chatLog.scrollHeight;
}

function appendDateDivider(label) {
  const div = document.createElement("div");
  div.className = "date-divider";
  div.textContent = label;
  els.chatLog.appendChild(div);
  scrollChatBottom();
}

function appendSystemNote(text) {
  const div = document.createElement("div");
  div.className = "system-note";
  div.textContent = text;
  els.chatLog.appendChild(div);
  scrollChatBottom();
}

function buildAttachCard(attach) {
  const card = document.createElement("div");
  card.className = "attach-card";
  const rowsHtml = attach.rows.map(([k, v]) =>
    `<div class="attach-row"><span>${k}</span><strong>${v}</strong></div>`
  ).join("");
  const totalHtml = attach.total
    ? `<div class="attach-row total"><span>${attach.total[0]}</span><span>${attach.total[1]}</span></div>`
    : "";
  const hiHtml = attach.highlight
    ? `<div class="attach-highlight">${attach.highlight}</div>`
    : "";
  card.innerHTML = `
    <div class="attach-head ${attach.type}">
      <span>${attach.title}</span>
      <span>${attach.badge}</span>
    </div>
    <div class="attach-body">
      ${rowsHtml}
      ${totalHtml}
      ${hiHtml}
    </div>
  `;
  return card;
}

function appendMessage(side, payload, opts = {}) {
  const row = document.createElement("div");
  row.className = `msg-row ${side}`;

  if (side === "other") {
    const av = document.createElement("div");
    av.className = "msg-avatar";
    av.textContent = "ユ";
    row.appendChild(av);
  }

  if (payload.attach) {
    row.appendChild(buildAttachCard(payload.attach));
  } else {
    const b = document.createElement("div");
    b.className = "bubble";
    b.textContent = payload.text;
    row.appendChild(b);
  }

  const meta = document.createElement("div");
  meta.className = "msg-meta";
  if (side === "me") {
    const readSpan = document.createElement("span");
    readSpan.className = "read-mark" + (opts.unread ? " unread" : "");
    readSpan.textContent = opts.unread ? "未読" : "既読";
    meta.appendChild(readSpan);
  }
  const timeSpan = document.createElement("span");
  timeSpan.textContent = payload.time || els.statusClock.textContent;
  meta.appendChild(timeSpan);
  row.appendChild(meta);

  els.chatLog.appendChild(row);
  scrollChatBottom();
  return row;
}

async function sendOtherMessages(list) {
  const mood = getMood();
  const baseDelay = mood === "danger" ? 1150 : mood === "tense" ? 820 : 540;

  for (const m of list) {
    els.typingText.textContent = mood === "danger" ? "ユウトが迷いながら入力中" : "ユウトが入力中";
    els.typingBar.classList.add("active");
    scrollChatBottom();
    await wait(baseDelay);
    els.typingBar.classList.remove("active");
    appendMessage("other", m);
    window.midiAudio.playSfx("sfx_message_receive.mid");
    if (m.time) els.statusClock.textContent = m.time;
    await wait(220);
  }
}

function clearActionArea(hint = "ユウトのメッセージを待っています…") {
  els.choicesHint.textContent = hint;
  els.choicesList.innerHTML = "";
}

function renderContinueButton(label, onClick) {
  els.choicesHint.textContent = "つぎへすすむ";
  els.choicesList.innerHTML = "";
  const btn = document.createElement("button");
  btn.className = "choice-btn next-btn";
  btn.textContent = label;
  btn.addEventListener("click", () => {
    if (isBusy) return;
    onClick();
  });
  els.choicesList.appendChild(btn);
}

// ---------- Episode & Step Engine ----------
async function startEpisode(epIndex) {
  state.epIndex = epIndex;
  state.stepIndex = 0;
  const ep = EPISODES[epIndex];

  els.statusDate.textContent = ep.dateLabel;
  els.headerSub.textContent = ep.headerSub;
  els.stepEpLabel.textContent = ep.shortTitle;
  els.sideChapter.textContent = ep.shortTitle;
  els.sideEvidence.textContent = ep.evidence;

  if (!state.unlockedKnowledge.includes(ep.knowledgeKey)) {
    state.unlockedKnowledge.push(ep.knowledgeKey);
  }

  appendDateDivider(`${ep.dateLabel}　${ep.title}`);
  await playStep(0);
}

async function playStep(stepIndex) {
  isBusy = true;
  state.stepIndex = stepIndex;
  const ep = EPISODES[state.epIndex];
  const step = ep.steps[stepIndex];

  els.stepNameLabel.textContent = step.stepName;
  els.sideStep.textContent = step.stepName;
  if (step.time) els.statusClock.textContent = step.time;
  updateUI();

  clearActionArea("新着メッセージを受信中…");
  await sendOtherMessages(step.messages);

  // スナップショット保存（10秒リトライ用）
  snapshotBeforeStep = {
    stateCopy: JSON.parse(JSON.stringify(state)),
    chatHtml: els.chatLog.innerHTML
  };

  isBusy = false;
  renderStepInteraction(step);
}

function renderStepInteraction(step) {
  if (step.type === "choice") renderChoiceStep(step);
  else if (step.type === "tap") renderTapStep(step);
  else if (step.type === "budget") renderBudgetStep(step);
  else if (step.type === "phrase") renderPhraseStep(step);
}

// 1) 通常選択肢ステップ
function renderChoiceStep(step) {
  els.choicesHint.textContent = "あなたの返信をえらぶ";
  els.choicesList.innerHTML = "";
  step.choices.forEach(ch => {
    const btn = document.createElement("button");
    btn.className = "choice-btn";
    btn.textContent = ch.label;
    btn.addEventListener("click", () => {
      if (isBusy) return;
      handleChoice(step, ch);
    });
    els.choicesList.appendChild(btn);
  });
}

async function handleChoice(step, choice) {
  isBusy = true;
  clearActionArea("送信中…");

  const cleanText = choice.label.replace(/^「|」$/g, "");
  appendMessage("me", { text: cleanText, time: els.statusClock.textContent });
  window.midiAudio.playSfx("sfx_message_send.mid");

  applyDeltas(choice.axisDelta, choice.stateDelta);
  await wait(320);

  if (choice.tone === "good") window.midiAudio.playSfx("sfx_choice_positive.mid");
  else if (choice.tone === "bad") window.midiAudio.playSfx("sfx_choice_negative.mid");

  if (choice.reply && choice.reply.length) {
    await sendOtherMessages(choice.reply);
  }

  if (choice.immediateBadEnd) {
    await triggerContactLossSequence(
      choice.immediateBadEnd.tag,
      choice.immediateBadEnd.title,
      choice.immediateBadEnd.desc,
      choice.immediateBadEnd.hint
    );
    isBusy = false;
    return;
  }

  if (choice.forceContactLoss || state.mental <= 10 || state.bond <= 10) {
    await triggerContactLossSequence(
      "連絡途絶（GAME OVER）",
      "あれから、ユウトと連絡が取れなくなった。",
      "数日後、心配になってメッセージを送ったが、いつまで経っても『既読』がつかない。追い詰められたユウトは、ひとりで抱え込んだまま連絡を断ってしまったようだ。",
      "【実態データ】B4S調査(2024)では、相談相手がいる人は生活リズムの安定が27ptも高くなります。一方、全国調査では退所後に連絡先不明・途絶になるケースが多く、支援が届かなくなる最大の壁が『孤立』です。"
    );
    isBusy = false;
    return;
  }

  if (choice.followUpNote) {
    appendSystemNote(choice.followUpNote);
  }

  // 実践フィードバック型リトライ（店長に怒られて戻ってくる・コンビニで断られる等）
  if (choice.retryHere) {
    isBusy = false;
    renderChoiceStep(step);
    els.choicesHint.textContent = "💡 今の結果をふまえて、もう一度アドバイスし直そう！";
    return;
  }

  isBusy = false;
  advanceAfterStep();
}

// 2) ミニ操作①：書類・DMタップステップ
function renderTapStep(step) {
  const task = step.tapTask;
  els.choicesHint.textContent = task.instruction;
  els.choicesList.innerHTML = "";

  const foundIds = new Set();
  const feedback = document.createElement("div");
  feedback.className = "tap-feedback";
  feedback.textContent = `見つけた数：0 / ${task.requiredCount}`;

  const card = document.createElement("div");
  card.className = "tap-card";
  card.innerHTML = `
    <div class="attach-head ${task.cardType}">
      <span>${task.title}</span>
      <span>${task.badge}</span>
    </div>
  `;

  const sendBtn = document.createElement("button");
  sendBtn.className = "choice-btn next-btn";
  sendBtn.textContent = `2か所見つけてユウトに教える（0/${task.requiredCount}）`;
  sendBtn.disabled = true;

  task.items.forEach(item => {
    const rowBtn = document.createElement("button");
    rowBtn.className = "tap-item";
    rowBtn.innerHTML = `<span>${item.label}</span><strong>${item.value}</strong>`;
    rowBtn.addEventListener("click", () => {
      if (isBusy || foundIds.has(item.id)) return;
      if (item.correct) {
        foundIds.add(item.id);
        rowBtn.classList.add("found");
        rowBtn.innerHTML = `<span>✅ ${item.label}</span><strong>${item.value}</strong>`;
        window.midiAudio.playSfx("sfx_choice_positive.mid");
        if (foundIds.size >= task.requiredCount) {
          feedback.className = "tap-feedback ok";
          feedback.textContent = "バッチリ！2か所とも見つけたよ。下のボタンでユウトに送ろう！";
          sendBtn.disabled = false;
          sendBtn.textContent = "📤 ここを確認して！とアドバイスを送る";
        } else {
          feedback.className = "tap-feedback ok";
          feedback.textContent = `正解！あと ${task.requiredCount - foundIds.size} か所見つけよう。`;
          sendBtn.textContent = `2か所見つけてユウトに教える（${foundIds.size}/${task.requiredCount}）`;
        }
      } else {
        rowBtn.classList.remove("wrong");
        void rowBtn.offsetWidth;
        rowBtn.classList.add("wrong");
        window.midiAudio.playSfx("sfx_choice_negative.mid");
        feedback.className = "tap-feedback";
        feedback.textContent = `おしい！ ${item.wrongMsg}`;
      }
    });
    card.appendChild(rowBtn);
  });

  sendBtn.addEventListener("click", async () => {
    if (isBusy || sendBtn.disabled) return;
    isBusy = true;
    clearActionArea("送信中…");
    appendMessage("me", { text: task.sendPreview, time: els.statusClock.textContent });
    window.midiAudio.playSfx("sfx_message_send.mid");
    applyDeltas(task.axisDelta, task.stateDelta);
    await wait(300);
    await sendOtherMessages(task.reply);
    isBusy = false;
    advanceAfterStep();
  });

  els.choicesList.appendChild(feedback);
  els.choicesList.appendChild(card);
  els.choicesList.appendChild(sendBtn);
}

// 3) ミニ操作②：手取り予算スライダーステップ
function renderBudgetStep(step) {
  const task = step.budgetTask;
  els.choicesHint.textContent = task.instruction;
  els.choicesList.innerHTML = "";

  const values = {};
  task.sliders.forEach(s => { values[s.id] = s.init; });

  const panel = document.createElement("div");
  panel.className = "budget-panel";

  const remainBar = document.createElement("div");
  remainBar.className = "budget-remain-bar";
  panel.appendChild(remainBar);

  const sendBtn = document.createElement("button");
  sendBtn.className = "choice-btn next-btn";

  const updateBudgetUI = () => {
    const used = Object.values(values).reduce((a, b) => a + b, 0);
    const remain = task.totalBudget - used;
    if (remain < 0) {
      remainBar.className = "budget-remain-bar over";
      remainBar.innerHTML = `<span>予算オーバー！</span><span>${remain.toLocaleString()}円</span>`;
      sendBtn.disabled = true;
      sendBtn.textContent = "合計が110,000円以下になるよう調整しよう";
    } else if (remain === 0) {
      remainBar.className = "budget-remain-bar exact";
      remainBar.innerHTML = `<span>残り配分額（ちょうどOK!）</span><span>¥0</span>`;
      sendBtn.disabled = false;
      sendBtn.textContent = "📤 この予算表をユウトに送る";
    } else {
      remainBar.className = "budget-remain-bar";
      remainBar.innerHTML = `<span>未配分（そのまま貯金へ）</span><span>+¥${remain.toLocaleString()}</span>`;
      sendBtn.disabled = false;
      sendBtn.textContent = "📤 この予算表をユウトに送る";
    }
  };

  task.sliders.forEach(s => {
    const row = document.createElement("div");
    row.className = "slider-row";
    const head = document.createElement("div");
    head.className = "slider-head";
    const valEl = document.createElement("strong");
    valEl.textContent = `¥${values[s.id].toLocaleString()}`;
    head.innerHTML = `<span>${s.label}</span>`;
    head.appendChild(valEl);

    const input = document.createElement("input");
    input.type = "range";
    input.min = s.min;
    input.max = s.max;
    input.step = s.step;
    input.value = s.init;
    input.addEventListener("input", () => {
      values[s.id] = Number(input.value);
      valEl.textContent = `¥${values[s.id].toLocaleString()}`;
      updateBudgetUI();
    });

    row.appendChild(head);
    row.appendChild(input);
    panel.appendChild(row);
  });

  updateBudgetUI();

  sendBtn.addEventListener("click", async () => {
    if (isBusy || sendBtn.disabled) return;
    isBusy = true;
    clearActionArea("送信中…");

    const used = Object.values(values).reduce((a, b) => a + b, 0);
    const totalSaving = values.saving + (task.totalBudget - used);
    const summaryText =
      `今月の予算表つくったよ！\n` +
      `・固定費(スマホ等)：29,000円\n` +
      `・食費・日用品：${values.food.toLocaleString()}円\n` +
      `・交際・娯楽：${values.fun.toLocaleString()}円\n` +
      `・急な出費(予備費)：${values.emergency.toLocaleString()}円\n` +
      `・貯金：${totalSaving.toLocaleString()}円`;

    appendMessage("me", { text: summaryText, time: els.statusClock.textContent });
    window.midiAudio.playSfx("sfx_message_send.mid");

    // 予算のバランス採点
    let score = 65;
    let replies = [];
    let note = "";
    if (totalSaving >= 20000 && values.emergency >= 5000 && values.fun >= 10000 && values.food >= 25000) {
      score = 100;
      window.midiAudio.playSfx("sfx_choice_positive.mid");
      applyDeltas({ money: 100 }, { money: +18000, mental: +8, bond: +10 });
      replies = [
        { text: `うわ、めっちゃ見やすい！！これなら楽しみも残しつつ、毎月${totalSaving.toLocaleString()}円も貯金できるんだ！`, time: "18:55" },
        { text: "急な出費の枠まで入れてくれてるの安心感すごいわ。今月からこの通りやってみる！", time: "18:56" }
      ];
      note = "【理想的なバランス！】生活費・楽しみ・予備費・貯金の4つを揃えると、無理なく貯金が続きます。";
    } else if (totalSaving < 10000 || values.emergency === 0) {
      score = 55;
      window.midiAudio.playSfx("sfx_choice_negative.mid");
      applyDeltas({ money: 55 }, { money: +4000, mental: +2, bond: +2 });
      replies = [
        { text: "なるほど〜、けっこう自由に使えそうで嬉しいけど、貯金と急な出費の枠ちょっと少なめかも？まあ今月試してみるわ！", time: "18:56" }
      ];
      note = "【ヒント】実家クッションがない単身自活では、毎月『予備費5,000円以上＋貯金2万円前後』を先取りで確保しておくと急なピンチに耐えられます。";
    } else {
      score = 82;
      window.midiAudio.playSfx("sfx_choice_positive.mid");
      applyDeltas({ money: 82 }, { money: +12000, mental: +2, bond: +6 });
      replies = [
        { text: `おお〜！こうやって数字で分けてみると意外とやりくりできそうだな！毎月${totalSaving.toLocaleString()}円貯まるの頼もしい！`, time: "18:55" }
      ];
      note = "【Good】手取りを先に枠分けする習慣がつくだけで、使いすぎや家賃滞納のリスクが大きく下がります！";
    }

    await wait(300);
    await sendOtherMessages(replies);
    appendSystemNote(note);
    isBusy = false;
    advanceAfterStep();
  });

  els.choicesList.appendChild(panel);
  els.choicesList.appendChild(sendBtn);
}

// 4) ミニ操作③：窓口・SOSセリフ組み立てステップ
function renderPhraseStep(step) {
  const task = step.phraseTask;
  els.choicesHint.textContent = task.instruction;
  els.choicesList.innerHTML = "";

  const chosen = task.slots.map(() => 0);

  const preview = document.createElement("div");
  preview.className = "phrase-preview";

  const updatePreview = () => {
    const full = task.slots.map((sl, i) => sl.options[chosen[i]].text).join("");
    preview.textContent = `「${full}」`;
  };
  updatePreview();
  els.choicesList.appendChild(preview);

  task.slots.forEach((slot, sIdx) => {
    const wrap = document.createElement("div");
    wrap.className = "phrase-slot";
    const lbl = document.createElement("div");
    lbl.className = "phrase-slot-label";
    lbl.textContent = slot.label;
    wrap.appendChild(lbl);

    const optsDiv = document.createElement("div");
    optsDiv.className = "phrase-opts";
    slot.options.forEach((opt, oIdx) => {
      const btn = document.createElement("button");
      btn.className = "phrase-opt-btn" + (oIdx === 0 ? " selected" : "");
      btn.textContent = opt.text;
      btn.addEventListener("click", () => {
        chosen[sIdx] = oIdx;
        optsDiv.querySelectorAll(".phrase-opt-btn").forEach((b, k) => {
          b.classList.toggle("selected", k === oIdx);
        });
        updatePreview();
      });
      optsDiv.appendChild(btn);
    });
    wrap.appendChild(optsDiv);
    els.choicesList.appendChild(wrap);
  });

  const sendBtn = document.createElement("button");
  sendBtn.className = "choice-btn next-btn";
  sendBtn.textContent = "📤 このセリフをユウトに送る";
  sendBtn.addEventListener("click", async () => {
    if (isBusy) return;
    isBusy = true;
    clearActionArea("送信中…");

    const full = task.slots.map((sl, i) => sl.options[chosen[i]].text).join("");
    const avgScore = Math.round(
      task.slots.reduce((sum, sl, i) => sum + sl.options[chosen[i]].score, 0) / task.slots.length
    );

    appendMessage("me", { text: `そのままこれで伝えてみな！\n「${full}」`, time: els.statusClock.textContent });
    window.midiAudio.playSfx("sfx_message_send.mid");
    applyDeltas({ [task.axisKey]: avgScore }, { mental: avgScore >= 80 ? +10 : +2, bond: avgScore >= 80 ? +10 : +4 });

    await wait(320);
    window.midiAudio.playSfx(avgScore >= 80 ? "sfx_choice_positive.mid" : "sfx_choice_negative.mid");
    await sendOtherMessages(avgScore >= 80 ? task.goodReply : task.midReply);
    if (task.followUpNote) appendSystemNote(task.followUpNote);

    isBusy = false;
    advanceAfterStep();
  });

  els.choicesList.appendChild(sendBtn);
}

function applyDeltas(axisDelta, stateDelta) {
  for (const [k, v] of Object.entries(axisDelta || {})) {
    state.axisSamples[k].push(v);
  }
  const sd = stateDelta || {};
  state.money += sd.money || 0;
  state.mental = clamp(state.mental + (sd.mental || 0), 0, 100);
  state.bond = clamp(state.bond + (sd.bond || 0), 0, 100);
  if (sd.housing) state.housing = sd.housing;
  updateUI();
}

function advanceAfterStep() {
  const ep = EPISODES[state.epIndex];
  if (state.stepIndex < ep.steps.length - 1) {
    const nextStep = ep.steps[state.stepIndex + 1];
    renderContinueButton(`次へ進む（${nextStep.stepName}） ▶`, () => {
      playStep(state.stepIndex + 1);
    });
  } else if (!state.singleEpMode && state.epIndex < EPISODES.length - 1) {
    const nextEp = EPISODES[state.epIndex + 1];
    renderContinueButton(`次のエピソードへ（${nextEp.shortTitle}） ▶`, () => {
      startEpisode(state.epIndex + 1);
    });
  } else {
    renderContinueButton("📊 採点結果・レーダーチャートを見る ▶", () => {
      showResultScreen(false);
    });
  }
}

// ---------- Contact Loss Bad End ----------
async function triggerContactLossSequence(tag, title, desc, hint) {
  els.phoneFrame.setAttribute("data-mood", "danger");
  els.headerSub.textContent = "最終オンライン 3日前";
  setBgm("bad_end.mid", "bad_end.mid（バッドエンド）");
  await wait(650);
  appendDateDivider("3日後");
  appendMessage("me", { text: "ユウト、大丈夫？ちゃんと寝れてる？", time: "20:10" }, { unread: true });
  window.midiAudio.playSfx("sfx_message_send.mid");
  await wait(950);
  appendDateDivider("1週間後");
  appendMessage("me", { text: "返事ないけど心配してるよ。いつでも連絡して！", time: "21:45" }, { unread: true });
  window.midiAudio.playSfx("sfx_message_send.mid");
  await wait(900);
  appendSystemNote("……メッセージに「既読」がつかない。");
  await wait(850);

  els.badEndTag.textContent = tag;
  els.badEndTitle.textContent = title;
  els.badEndDesc.textContent = desc;
  els.badEndHint.textContent = hint;
  els.badEndScreen.classList.add("active");
}

function retryFromLastStep() {
  if (!snapshotBeforeStep) return;
  const prevRetries = state.retries + 1;
  state = JSON.parse(JSON.stringify(snapshotBeforeStep.stateCopy));
  state.retries = prevRetries;
  els.chatLog.innerHTML = snapshotBeforeStep.chatHtml;
  els.badEndScreen.classList.remove("active");

  const ep = EPISODES[state.epIndex];
  const step = ep.steps[state.stepIndex];
  els.headerSub.textContent = ep.headerSub;
  els.statusDate.textContent = ep.dateLabel;
  if (step.time) els.statusClock.textContent = step.time;
  setBgm("main_theme_neutral.mid", "main_theme_neutral.mid（通常）");
  appendSystemNote("🔄 やり直し：もう一度、ユウトへの返信を選んでみよう！");
  updateUI();
  renderStepInteraction(step);
}

// ---------- Result Screen & SVG Radar ----------
function buildRadarSVG(scores) {
  const size = 250;
  const cx = size / 2;
  const cy = size / 2 + 6;
  const rMax = 84;
  const n = AXES.length;
  const angleAt = i => (-Math.PI / 2) + (i * 2 * Math.PI) / n;
  const pt = (i, ratio) => [
    cx + Math.cos(angleAt(i)) * rMax * ratio,
    cy + Math.sin(angleAt(i)) * rMax * ratio
  ];

  const grids = [0.25, 0.5, 0.75, 1.0].map(ratio => {
    const pts = AXES.map((_, i) => pt(i, ratio).map(v => v.toFixed(1)).join(",")).join(" ");
    return `<polygon points="${pts}" fill="none" stroke="#d5dee8" stroke-width="1" />`;
  }).join("");

  const axesLines = AXES.map((ax, i) => {
    const [x2, y2] = pt(i, 1.0);
    const [lx, ly] = pt(i, 1.24);
    const anchor = Math.abs(lx - cx) < 10 ? "middle" : lx > cx ? "start" : "end";
    return `
      <line x1="${cx}" y1="${cy}" x2="${x2.toFixed(1)}" y2="${y2.toFixed(1)}" stroke="#cbd5e1" stroke-width="1" />
      <text x="${lx.toFixed(1)}" y="${(ly + 3).toFixed(1)}" font-size="10.5" font-weight="700" fill="#1e3a5f" text-anchor="${anchor}">${ax.label}</text>
    `;
  }).join("");

  const dataPts = AXES.map((ax, i) => pt(i, clamp((scores[ax.key] || 0) / 100, 0.08, 1.0)));
  const polyStr = dataPts.map(p => `${p[0].toFixed(1)},${p[1].toFixed(1)}`).join(" ");
  const dots = dataPts.map(p =>
    `<circle cx="${p[0].toFixed(1)}" cy="${p[1].toFixed(1)}" r="4" fill="#df762a" stroke="#fff" stroke-width="1.5" />`
  ).join("");

  return `
    <svg width="${size}" height="${size}" viewBox="0 0 ${size} ${size}" xmlns="http://www.w3.org/2000/svg">
      ${grids}
      ${axesLines}
      <polygon points="${polyStr}" fill="rgba(40, 110, 103, 0.28)" stroke="#286e67" stroke-width="2.4" />
      ${dots}
    </svg>
  `;
}

function showResultScreen(fromBadEnd) {
  els.badEndScreen.classList.remove("active");
  if (!fromBadEnd) {
    setBgm("clear_good_end.mid", "clear_good_end.mid（クリア）");
  }

  const scores = getAxisAverages();
  const total = Math.round(AXES.reduce((sum, ax) => sum + scores[ax.key], 0) / AXES.length);

  let rank = "C";
  let typeName = "まずは型を知ろう！見習いサポーター";
  let summary = "自立の落とし穴は『知っていれば防げる手順』がほとんどです。下の実践メモを見て、もう一度チャレンジしてみよう！";

  if (!fromBadEnd && total >= 88) {
    rank = "S";
    typeName = "最強の自立ナビゲーター";
    summary = "明細の読み方・予算設計・役所の免除申請・社員寮の安全な脱出手順までパーフェクト！この『手順の型』が自分自身の最強のクッションになります。";
  } else if (!fromBadEnd && total >= 72) {
    rank = "A";
    typeName = "頼れる伴走者タイプ";
    summary = "具体的な行動まで踏み込んでユウトを導けました！レーダーチャートで少し低かった項目を復習すると、さらに盤石になります。";
  } else if (!fromBadEnd && total >= 55) {
    rank = "B";
    typeName = "気持ちに寄り添う応援タイプ";
    summary = "優しさは十分ですが、制度や手続きの具体的な手順に少し抜けが残りました。別エピソードややり直しでSランクを狙ってみよう！";
  }

  els.resultTag.textContent = fromBadEnd
    ? `途中終了（やり直し回数：${state.retries}回）`
    : `実践チュートリアル完了！（やり直し：${state.retries}回）`;
  els.resultRank.textContent = rank;
  els.resultType.textContent = typeName;
  els.resultScoreText.textContent = `総合スコア：${total} / 100点`;
  els.resultSummary.textContent = summary;

  els.radarWrap.innerHTML = buildRadarSVG(scores);
  els.axisScores.innerHTML = AXES.map(ax => `
    <div class="axis-chip">
      <span>${ax.label}</span>
      <strong>${scores[ax.key]}点</strong>
    </div>
  `).join("");

  const keys = state.unlockedKnowledge.length ? state.unlockedKnowledge : Object.keys(KNOWLEDGE_CARDS);
  els.knowledgeList.innerHTML = keys.map(k => {
    const item = KNOWLEDGE_CARDS[k];
    return `
      <div class="k-item">
        <div class="k-item-title">${item.title}</div>
        <div class="k-item-body">${item.body}</div>
      </div>
    `;
  }).join("");

  els.resultScreen.classList.add("active");
}

function startNewGame(epIndex = 0, singleEpMode = false) {
  state = createInitialState(epIndex, singleEpMode);
  snapshotBeforeStep = null;
  els.chatLog.innerHTML = "";
  els.titleScreen.classList.remove("active");
  els.badEndScreen.classList.remove("active");
  els.resultScreen.classList.remove("active");
  setBgm("main_theme_neutral.mid", "main_theme_neutral.mid（通常）");
  updateUI();
  startEpisode(epIndex);
}

// ---------- Event Listeners ----------
document.getElementById("btnStartAll").addEventListener("click", () => startNewGame(0, false));
document.querySelectorAll(".ep-pick-btn").forEach(btn => {
  btn.addEventListener("click", () => startNewGame(Number(btn.dataset.ep), true));
});
document.getElementById("btnHome").addEventListener("click", () => {
  els.titleScreen.classList.add("active");
});
els.btnMute.addEventListener("click", () => {
  const muted = window.midiAudio.toggleMute();
  els.btnMute.textContent = muted ? "🔇" : "🔊";
});
document.getElementById("btnRetryStep").addEventListener("click", retryFromLastStep);
document.getElementById("btnBadToResult").addEventListener("click", () => showResultScreen(true));
document.getElementById("btnPlayAgain").addEventListener("click", () => startNewGame(0, false));
document.getElementById("btnBackToChat").addEventListener("click", () => {
  els.resultScreen.classList.remove("active");
});
document.getElementById("btnTogglePanel").addEventListener("click", () => {
  const strip = document.getElementById("statusStrip");
  strip.style.display = strip.style.display === "none" ? "grid" : "none";
});

// 初期表示
state = createInitialState(0, false);
updateUI();
