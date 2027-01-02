"use strict";
/* =====================================================================
   DataEng Quest — inglês técnico para Python & Dados
   Estrutura: DADOS (assets/content.js) -> VOZ/SOM -> ESTADO -> TELAS -> JOGO
   ===================================================================== */

/* Ícone de alto-falante reutilizável (SVG, sem depender de emoji) */
var SPK = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 9v6h4l5 5V4L7 9H3zm13.5 3a4.5 4.5 0 0 0-2.5-4v8a4.5 4.5 0 0 0 2.5-4zM14 3.2v2.1a7 7 0 0 1 0 13.4v2.1a9 9 0 0 0 0-17.6z"/></svg>';
document.querySelectorAll(".spk").forEach(function(el){ el.innerHTML = SPK; });

/* DADOS (PHASES, TRANSLATIONS, TOKEN_PT, PHRASES, ERROR_DETECTIVE)
   ficam em assets/content.js, carregado antes deste script. */

/* =====================================================================
   VOZ (Text-to-Speech en-US) + SONS DE FEEDBACK
   ===================================================================== */
var speed = 0.75; /* padrão pausado | 1.0 normal — alternado na barra do topo */
var speakSeq = 0; /* cancela os trechos anteriores ao tocar em outro áudio */
var lastSay = null; /* último áudio, para repetir com R/Espaço no teclado */

/* Quebra o texto em trechos para falar pausadamente:
   - modo pausado (0.75x): grupos de até 3 palavras, com pausa entre eles
   - modo normal: pausa natural nas vírgulas e nos pontos */
function speakChunks(text, paused){
  var clean = String(text).replace(/\s+/g, " ").trim();
  if(!clean) return [];
  if(paused){
    var words = clean.split(" ");
    if(words.length <= 2) return [clean];
    var groups = [];
    for(var i=0;i<words.length;i+=3) groups.push(words.slice(i, i+3).join(" "));
    return groups;
  }
  var parts = clean.match(/[^.!?,;]+[.!?,;]?/g) || [clean];
  return parts.map(function(s){ return s.trim(); }).filter(function(s){ return s.length > 0; });
}

function speak(text, rate){
  if(!("speechSynthesis" in window)){ toast("Este navegador não tem voz (speechSynthesis). Tente o Chrome."); return; }
  var r = rate || speed;
  lastSay = { text: text, rate: r };
  var paused = r <= 0.75; /* lento = pausado, trecho por trecho */
  var chunks = speakChunks(text, paused);
  if(chunks.length === 0) return;
  var seq = ++speakSeq;
  window.speechSynthesis.cancel();
  var voices = window.speechSynthesis.getVoices();
  var voice = null;
  for(var i=0;i<voices.length;i++){
    if(voices[i].lang && voices[i].lang.replace("_","-").toLowerCase().indexOf("en-us") === 0){ voice = voices[i]; break; }
  }
  function speakNext(idx){
    if(seq !== speakSeq || idx >= chunks.length) return;
    var u = new SpeechSynthesisUtterance(chunks[idx]);
    u.lang = "en-US";
    /* Frase longa em velocidade normal também desacelera um pouco */
    u.rate = paused ? Math.min(r, 0.8) : (chunks.join(" ").split(" ").length > 6 ? r * 0.92 : r);
    if(voice) u.voice = voice;
    var advanced = false;
    function advance(){
      if(advanced) return;
      advanced = true;
      if(seq === speakSeq && idx < chunks.length - 1)
        setTimeout(function(){ speakNext(idx + 1); }, paused ? 450 : 260);
    }
    u.onend = advance;
    u.onerror = advance;
    window.speechSynthesis.speak(u);
  }
  speakNext(0);
}
if("speechSynthesis" in window){ window.speechSynthesis.getVoices(); window.speechSynthesis.onvoiceschanged = function(){ window.speechSynthesis.getVoices(); }; }

/* Bipes curtos de acerto/erro com WebAudio (criado no primeiro toque) */
var audioCtx = null;
function beep(notes){
  try{
    if(!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    if(audioCtx.state === "suspended") audioCtx.resume();
    notes.forEach(function(freq, i){
      var o = audioCtx.createOscillator(), g = audioCtx.createGain();
      o.type = "sine"; o.frequency.value = freq;
      g.gain.setValueAtTime(0.12, audioCtx.currentTime + i*0.11);
      g.gain.exponentialRampToValueAtTime(0.001, audioCtx.currentTime + i*0.11 + 0.22);
      o.connect(g); g.connect(audioCtx.destination);
      o.start(audioCtx.currentTime + i*0.11);
      o.stop(audioCtx.currentTime + i*0.11 + 0.24);
    });
  }catch(e){ /* sem áudio, o feedback visual continua */ }
}
var soundOk = function(){ beep([660, 880]); };
var soundNo = function(){ beep([220, 165]); };

/* =====================================================================
   ESTADO DO JOGO (salvo neste aparelho — ver PERSISTÊNCIA abaixo)
   ===================================================================== */
var state = {
  xp: 0,
  streak: 0,          /* acertos seguidos */
  bestStreak: 0,
  unlocked: 1,        /* maior fase liberada */
  results: {},        /* faseId -> {best: %, stars: n} */
  phase: null,        /* fase atual em estudo/jogo */
  queue: [],          /* perguntas da tentativa */
  qIndex: 0,
  hearts: 3,
  correct: 0,
  answered: false,
  /* Ideias dos repositórios de referência (LibreLingo, FreeLingo, Lexora, Julia): */
  mastery: {},        /* "fase:palavra" -> {box, nextReview, attempts, hits} (SRS com data) */
  dailyLog: {},       /* "AAAA-MM-DD" -> {xp, answered, correct, modes:{habilidade:{answered,correct}}} */
  skillStats: {},     /* habilidade -> {answered, correct} acumulado */
  attemptLog: [],     /* tentativas individuais p/ CSV: {at,date,skill,ok,item,phase} */
  errorNotebook: [],  /* caderno de erros: itens errados para refazer */
  dailySimDate: "",   /* último dia com XP no simulador de daily */
  spoken: {},         /* palavras já pontuadas no treino de pronúncia */
  attempts: {},       /* tentativas por fase (gira as perguntas ao rejogar) */
  totalAnswered: 0,   /* para a precisão geral do painel */
  totalCorrect: 0,
  reviewQueue: [],    /* fila da revisão inteligente */
  reviewDone: 0,
  reviewTotal: 0,
  /* Progresso entre visitas (persistido) */
  xpToday: 0,         /* XP ganho hoje, para a meta diária */
  xpDate: "",         /* dia (AAAA-MM-DD local) ao qual xpToday se refere */
  dayStreak: 0,       /* dias seguidos estudando */
  lastStudyDate: "",  /* último dia com XP ganho */
  dailyDoneDate: "",  /* último dia em que a revisão de 10 min foi concluída */
  dailySessions: 0,   /* total de revisões do dia concluídas */
  listenBestSpeed: 0  /* maior velocidade já acertada no treino de escuta */
};
var DAILY_GOAL_XP = 100; /* meta de XP por dia mostrada no painel */

/* =====================================================================
   PERSISTÊNCIA — progresso salvo neste aparelho (localStorage)
   Salva: XP, sequência, fases liberadas, estrelas, SRS com data de
   revisão, pronúncias pontuadas, tentativas, precisão, histórico
   diário por habilidade, meta do dia, dias seguidos e velocidade da
   voz. Sem conta e sem servidor: cada aparelho/navegador tem o seu
   progresso — leve para outro com Exportar/Importar backup (JSON).
   ===================================================================== */
var STORAGE_KEY = "dataeng-quest-progress-v1";
var lastKnownXp = null;  /* para creditar só o XP novo na meta do dia */
var saveFailed = false;  /* navegador bloqueou o salvamento */

function dateKey(d){
  var m = d.getMonth() + 1, day = d.getDate();
  return d.getFullYear() + "-" + (m < 10 ? "0" : "") + m + "-" + (day < 10 ? "0" : "") + day;
}
function todayKey(){ return dateKey(new Date()); }
function yesterdayKey(){
  var d = new Date(); d.setDate(d.getDate() - 1);
  return dateKey(d);
}
function addDaysKey(days){
  var d = new Date(); d.setDate(d.getDate() + days);
  return dateKey(d);
}
function shortDate(key){ /* AAAA-MM-DD -> DD/MM */
  var parts = String(key || "").split("-");
  return parts.length === 3 ? parts[2] + "/" + parts[1] : "";
}
function clampInt(v, min, max){
  v = Math.floor(Number(v));
  if(!isFinite(v)) return min;
  return Math.max(min, Math.min(max, v));
}

/* Habilidades acompanhadas no histórico (precisão por tipo de treino) */
var SKILLS = [
  ["listening", "🎧 Escuta"],
  ["translation", "🔤 Tradução & quiz"],
  ["detective", "🕵️ Detetive de erros"],
  ["builder", "🧱 Construtor de frases"],
  ["review", "🧠 Revisão (flashcards)"],
  ["match", "🧩 Pares rápidos"],
  ["speaking", "🎤 Pronúncia"]
];
function emptyDay(){ return { xp:0, answered:0, correct:0, modes:{} }; }
function dayEntry(key){
  if(!state.dailyLog[key]) state.dailyLog[key] = emptyDay();
  return state.dailyLog[key];
}
/* Registra uma resposta no histórico do dia e na precisão da habilidade.
   O XP do dia entra no saveProgress, pelo delta de state.xp. */
function logAnswer(skill, ok, label, phaseId){
  if(!skill) return;
  state.attemptLog.push({
    at: new Date().toISOString(), date: todayKey(), skill: skill,
    ok: ok ? 1 : 0, item: String(label || "").slice(0, 160),
    phase: phaseId || (state.phase ? state.phase.id : "")
  });
  if(state.attemptLog.length > 2000) state.attemptLog.splice(0, state.attemptLog.length - 2000);
  var day = dayEntry(todayKey());
  day.answered++;
  if(ok) day.correct++;
  if(!day.modes[skill]) day.modes[skill] = { answered:0, correct:0 };
  day.modes[skill].answered++;
  if(ok) day.modes[skill].correct++;
  if(!state.skillStats[skill]) state.skillStats[skill] = { answered:0, correct:0 };
  state.skillStats[skill].answered++;
  if(ok) state.skillStats[skill].correct++;
}
/* Caderno de erros: guarda o que foi errado para refazer depois.
   Mesmo item errado de novo só aumenta o contador. */
function recordError(entry){
  if(!entry) return;
  entry.key = entry.key || [entry.type || "item", entry.phaseId || "",
    entry.vocabEn || entry.en || entry.q || ""].join("|");
  for(var i=0;i<state.errorNotebook.length;i++){
    if(state.errorNotebook[i].key === entry.key){
      state.errorNotebook[i].count = (state.errorNotebook[i].count || 1) + 1;
      state.errorNotebook[i].lastDate = todayKey();
      return;
    }
  }
  entry.count = 1;
  entry.lastDate = todayKey();
  state.errorNotebook.unshift(entry);
  if(state.errorNotebook.length > 60) state.errorNotebook.length = 60;
}
function resolveError(key){
  state.errorNotebook = state.errorNotebook.filter(function(e){ return e.key !== key; });
}

function progressPayload(){
  return {
    app: "dataeng-quest",
    v: 2,
    xp: state.xp, streak: state.streak, bestStreak: state.bestStreak,
    unlocked: state.unlocked, results: state.results,
    mastery: state.mastery, spoken: state.spoken, attempts: state.attempts,
    totalAnswered: state.totalAnswered, totalCorrect: state.totalCorrect,
    xpToday: state.xpToday, xpDate: state.xpDate,
    dayStreak: state.dayStreak, lastStudyDate: state.lastStudyDate,
    dailyDoneDate: state.dailyDoneDate, dailySessions: state.dailySessions,
    listenBestSpeed: state.listenBestSpeed,
    dailyLog: state.dailyLog, skillStats: state.skillStats,
    attemptLog: state.attemptLog, errorNotebook: state.errorNotebook,
    dailySimDate: state.dailySimDate,
    speed: speed, savedAt: new Date().toISOString()
  };
}

function saveProgress(){
  /* Vira o dia: a meta diária recomeça, o XP total continua */
  var today = todayKey();
  if(state.xpDate !== today){ state.xpDate = today; state.xpToday = 0; }
  /* Ficou um dia sem estudar: a sequência de dias zera até o próximo XP */
  if(state.lastStudyDate && state.lastStudyDate !== today && state.lastStudyDate !== yesterdayKey())
    state.dayStreak = 0;
  if(lastKnownXp !== null && state.xp > lastKnownXp){
    var gainedXp = state.xp - lastKnownXp;
    state.xpToday += gainedXp;
    dayEntry(today).xp += gainedXp; /* histórico diário (gráfico + CSV) */
    if(state.lastStudyDate !== today){
      state.dayStreak = state.lastStudyDate === yesterdayKey() ? state.dayStreak + 1 : 1;
      state.lastStudyDate = today;
    }
  }
  lastKnownXp = state.xp;
  /* Mantém no máximo ~1 ano de histórico diário */
  var logKeys = Object.keys(state.dailyLog).sort();
  while(logKeys.length > 365){ delete state.dailyLog[logKeys.shift()]; }
  try{
    localStorage.setItem(STORAGE_KEY, JSON.stringify(progressPayload()));
    saveFailed = false;
  }catch(e){
    saveFailed = true; /* modo privado/bloqueado: o jogo segue na sessão */
  }
  renderSavedBar();
}

/* Aplica um objeto de progresso (do localStorage ou de um backup JSON).
   Aceita o formato antigo (v1, mastery numérico) e o atual (v2). */
function applyProgress(data){
  if(!data || typeof data !== "object") return false;
  if(data.v !== 1 && data.v !== 2) return false;
  if(data.app && data.app !== "dataeng-quest") return false;

  state.xp = clampInt(data.xp, 0, 1000000);
  state.streak = clampInt(data.streak, 0, 100000);
  state.bestStreak = clampInt(data.bestStreak, 0, 100000);
  state.unlocked = clampInt(data.unlocked, 1, PHASES.length);
  state.totalAnswered = clampInt(data.totalAnswered, 0, 1000000);
  state.totalCorrect = Math.min(state.totalAnswered, clampInt(data.totalCorrect, 0, 1000000));
  state.xpToday = clampInt(data.xpToday, 0, 100000);
  state.xpDate = typeof data.xpDate === "string" ? data.xpDate : "";
  state.dayStreak = clampInt(data.dayStreak, 0, 100000);
  state.lastStudyDate = typeof data.lastStudyDate === "string" ? data.lastStudyDate : "";
  state.dailyDoneDate = /^\d{4}-\d{2}-\d{2}$/.test(data.dailyDoneDate || "") ? data.dailyDoneDate : "";
  state.dailySessions = clampInt(data.dailySessions, 0, 100000);
  state.listenBestSpeed = [0, 0.75, 1, 1.25, 1.5].indexOf(data.listenBestSpeed) !== -1 ? data.listenBestSpeed : 0;
  if(data.speed === 0.75 || data.speed === 1) speed = data.speed;
  /* Progresso antigo (antes do áudio pausado): cai no pausado uma vez;
     depois disso, a velocidade escolhida na barra do topo é respeitada */
  if(data.dailySessions === undefined) speed = 0.75;

  state.results = {};
  if(data.results && typeof data.results === "object"){
    PHASES.forEach(function(p){
      var r = data.results[p.id];
      if(r && typeof r === "object")
        state.results[p.id] = { best: clampInt(r.best, 0, 100), stars: clampInt(r.stars, 0, 3) };
    });
  }
  /* Quem já tinha concluído a Fase 5 quando ela era a última ganha a Fase 6 */
  if(state.results[5] && state.unlocked < 6 && PHASES.length >= 6) state.unlocked = 6;

  state.mastery = {};
  if(data.mastery && typeof data.mastery === "object"){
    Object.keys(data.mastery).forEach(function(k){
      if(!/^[1-9]\d*:.+/.test(k)) return;
      var m = data.mastery[k];
      if(typeof m === "number"){
        /* Formato antigo: só a caixa. Vence hoje, para entrar na revisão. */
        var box = clampInt(m, 0, 5);
        state.mastery[k] = { box: box, nextReview: todayKey(), attempts: box, hits: box };
      }else if(m && typeof m === "object"){
        state.mastery[k] = {
          box: clampInt(m.box, 0, 5),
          nextReview: /^\d{4}-\d{2}-\d{2}$/.test(m.nextReview || "") ? m.nextReview : todayKey(),
          attempts: clampInt(m.attempts, 0, 100000),
          hits: clampInt(m.hits, 0, 100000)
        };
      }
    });
  }
  state.spoken = {};
  if(data.spoken && typeof data.spoken === "object"){
    Object.keys(data.spoken).forEach(function(k){
      if(/^[1-9]\d*:.+/.test(k) && data.spoken[k]) state.spoken[k] = true;
    });
  }
  state.attempts = {};
  if(data.attempts && typeof data.attempts === "object"){
    PHASES.forEach(function(p){
      if(data.attempts[p.id] != null) state.attempts[p.id] = clampInt(data.attempts[p.id], 0, 100000);
    });
  }
  state.dailyLog = {};
  if(data.dailyLog && typeof data.dailyLog === "object"){
    Object.keys(data.dailyLog).forEach(function(k){
      if(!/^\d{4}-\d{2}-\d{2}$/.test(k)) return;
      var d = data.dailyLog[k];
      if(!d || typeof d !== "object") return;
      var entry = {
        xp: clampInt(d.xp, 0, 100000),
        answered: clampInt(d.answered, 0, 100000),
        correct: clampInt(d.correct, 0, 100000),
        modes: {}
      };
      if(d.modes && typeof d.modes === "object"){
        SKILLS.forEach(function(s){
          var m = d.modes[s[0]];
          if(m && typeof m === "object")
            entry.modes[s[0]] = { answered: clampInt(m.answered, 0, 100000), correct: clampInt(m.correct, 0, 100000) };
        });
      }
      state.dailyLog[k] = entry;
    });
  }
  /* Progresso antigo sem histórico: o XP de hoje vira o primeiro registro */
  if(state.xpDate === todayKey() && state.xpToday > 0 && !state.dailyLog[todayKey()])
    state.dailyLog[todayKey()] = { xp: state.xpToday, answered:0, correct:0, modes:{} };
  state.skillStats = {};
  if(data.skillStats && typeof data.skillStats === "object"){
    SKILLS.forEach(function(s){
      var m = data.skillStats[s[0]];
      if(m && typeof m === "object")
        state.skillStats[s[0]] = { answered: clampInt(m.answered, 0, 1000000), correct: clampInt(m.correct, 0, 1000000) };
    });
  }
  state.attemptLog = [];
  if(Array.isArray(data.attemptLog)){
    state.attemptLog = data.attemptLog.slice(-2000).filter(function(a){
      return a && typeof a === "object" && typeof a.skill === "string";
    }).map(function(a){
      return { at: String(a.at || ""), date: String(a.date || ""), skill: a.skill,
               ok: a.ok ? 1 : 0, item: String(a.item || "").slice(0, 160),
               phase: clampInt(a.phase, 0, 99) || "" };
    });
  }
  state.errorNotebook = [];
  if(Array.isArray(data.errorNotebook)){
    state.errorNotebook = data.errorNotebook.slice(0, 60).filter(function(e){
      return e && typeof e === "object" && typeof e.key === "string";
    });
  }
  state.dailySimDate = /^\d{4}-\d{2}-\d{2}$/.test(data.dailySimDate || "") ? data.dailySimDate : "";
  lastKnownXp = state.xp;
  return true;
}

function loadProgress(){
  var data = null;
  try{
    var raw = localStorage.getItem(STORAGE_KEY);
    if(!raw) return false;
    data = JSON.parse(raw);
  }catch(e){ return false; }
  if(!applyProgress(data)) return false;
  return state.xp > 0 || state.unlocked > 1 || Object.keys(state.results).length > 0;
}

function renderSavedBar(){
  var bar = document.getElementById("saved-bar");
  var text = document.getElementById("saved-text");
  if(!bar || !text) return;
  bar.classList.toggle("warn", saveFailed);
  if(saveFailed){
    text.textContent = "Este navegador bloqueou o salvamento — o progresso vale só nesta visita.";
  }else if(state.xp > 0 || state.unlocked > 1){
    text.textContent = "Progresso salvo neste aparelho · " + state.xp + " XP · Fase " + state.unlocked + " liberada" +
      (state.dayStreak > 0 ? " · 🔥 " + state.dayStreak + (state.dayStreak === 1 ? " dia" : " dias") + " de estudo" : "");
  }else{
    text.textContent = "Seu progresso é salvo automaticamente neste aparelho.";
  }
}

/* --- SRS real: caixa de Leitner + data da próxima revisão (Anki) ---
   Intervalos por caixa: 0 = hoje, 1 = 1 dia, 2 = 3, 3 = 7, 4 = 14, 5 = 30. */
var SRS_INTERVALS = [0, 1, 3, 7, 14, 30];
function masteryKey(phaseId, en){ return phaseId + ":" + en; }
function getMastery(phaseId, en){
  return state.mastery[masteryKey(phaseId, en)] ||
    { box:0, nextReview:"", attempts:0, hits:0 };
}
function getBox(phaseId, en){ return getMastery(phaseId, en).box; }
function isDue(phaseId, en){
  var m = state.mastery[masteryKey(phaseId, en)];
  return !!m && m.nextReview && m.nextReview <= todayKey();
}
function dueCount(){
  var n = 0;
  PHASES.forEach(function(p){
    if(p.id > state.unlocked) return;
    p.vocab.forEach(function(v){ if(isDue(p.id, v[0])) n++; });
  });
  return n;
}
function nextReviewDate(){
  var best = "";
  PHASES.forEach(function(p){
    if(p.id > state.unlocked) return;
    p.vocab.forEach(function(v){
      var m = state.mastery[masteryKey(p.id, v[0])];
      if(m && m.nextReview && m.nextReview > todayKey() && (!best || m.nextReview < best))
        best = m.nextReview;
    });
  });
  return best;
}
/* delta +1 = acertou (sobe de caixa e agenda), -1 = deslize (desce uma),
   -5 = errou/não sabe (volta à caixa 0 e vence hoje). */
function bumpBox(phaseId, en, delta){
  var k = masteryKey(phaseId, en);
  var m = getMastery(phaseId, en);
  m = { box:m.box, nextReview:m.nextReview, attempts:m.attempts + 1, hits:m.hits + (delta > 0 ? 1 : 0) };
  m.box = delta <= -5 ? 0 : Math.max(0, Math.min(5, m.box + delta));
  m.nextReview = addDaysKey(SRS_INTERVALS[m.box]);
  state.mastery[k] = m;
  saveProgress();
  return m.box;
}
function masteryHtml(phaseId, en){
  var m = getMastery(phaseId, en), boxes = "";
  for(var i=1;i<=5;i++) boxes += '<i class="' + (i<=m.box ? "on" : "") + '"></i>';
  var label;
  if(m.attempts === 0) label = "nova";
  else if(m.nextReview <= todayKey()) label = "vence hoje";
  else label = (m.box >= 4 ? "dominada" : "caixa " + m.box + " de 5") + " · volta " + shortDate(m.nextReview);
  return '<span class="mastery" title="Repetição espaçada: acerte para a palavra subir de caixa e voltar mais tarde">🧠 <span class="boxes">' + boxes + '</span> ' + label + '</span>';
}

function levelInfo(xp){
  var lvl = Math.floor(xp / 120) + 1;
  var titles = ["Iniciante","Explorador de Dados","Analista em Formação","Analista de Dados","Data Engineer","Mestre do Pipeline"];
  return { n: lvl, title: titles[Math.min(lvl-1, titles.length-1)] };
}
function renderStats(){
  saveProgress(); /* toda mudança de XP/precisão já fica salva */
  document.getElementById("stat-xp").textContent = state.xp;
  var li = levelInfo(state.xp);
  document.getElementById("stat-level").textContent = "Nv " + li.n;
  document.getElementById("stat-level").title = li.title;
  document.getElementById("stat-streak").textContent = state.streak;
  renderDash();
}
/* Painel de estatísticas + meta (ideia: FreeLingo/Lexora) */
function renderDash(){
  var dash = document.getElementById("dash");
  if(!dash) return;
  var mastered = 0, seen = 0;
  PHASES.forEach(function(p){
    if(p.id > state.unlocked) return;
    p.vocab.forEach(function(v){
      var m = getMastery(p.id, v[0]);
      if(m.attempts > 0) seen++;
      if(m.box >= 4) mastered++;
    });
  });
  var toReview = dueCount();
  var acc = state.totalAnswered ? Math.round((state.totalCorrect / state.totalAnswered) * 100) + "%" : "—";
  var goalPct = Math.min(100, Math.round((state.xpToday / DAILY_GOAL_XP) * 100));
  var dailyDone = state.dailyDoneDate === todayKey();
  dash.innerHTML =
    '<div class="dash-card"><b>' + state.xpToday + ' / ' + DAILY_GOAL_XP + ' XP</b><span>META DE HOJE' +
      (state.dayStreak > 0 ? ' · 🔥 ' + state.dayStreak + (state.dayStreak === 1 ? ' DIA' : ' DIAS') : '') +
      ' · REVISÃO 10 MIN ' + (dailyDone ? '✓ FEITA' : 'PENDENTE') + '</span>' +
      '<div class="goal-bar"><i style="width:' + goalPct + '%"></i></div></div>' +
    '<div class="dash-card"><b>' + acc + '</b><span>PRECISÃO (' + state.totalCorrect + '/' + state.totalAnswered + ')</span></div>' +
    '<div class="dash-card"><b>' + mastered + ' 🏆</b><span>PALAVRAS DOMINADAS</span></div>' +
    '<div class="dash-card"><b>' + toReview + ' 🧠</b><span>CARTAS VENCIDAS HOJE' + (seen ? "" : " · jogue uma fase") + '</span></div>';
  renderHomeStatus();
  renderRetention();
}
/* Selos dos treinos na tela inicial: revisão do dia e recorde de escuta */
function renderHomeStatus(){
  var dailyBadge = document.getElementById("daily-badge");
  var listenBadge = document.getElementById("listen-badge");
  if(dailyBadge){
    var done = state.dailyDoneDate === todayKey();
    dailyBadge.textContent = done ? "✓ Feita hoje" : "Pendente hoje";
    dailyBadge.classList.toggle("done", done);
  }
  if(listenBadge){
    listenBadge.textContent = state.listenBestSpeed > 0
      ? "Recorde " + state.listenBestSpeed + "x"
      : "10 rodadas";
  }
  var errorsBadge = document.getElementById("errors-badge");
  if(errorsBadge){
    var errN = state.errorNotebook.length;
    errorsBadge.textContent = errN ? errN + (errN === 1 ? " erro" : " erros") : "Vazio ✓";
    errorsBadge.classList.toggle("done", errN === 0);
  }
  var simBadge = document.getElementById("sim-badge");
  if(simBadge){
    var simDone = state.dailySimDate === todayKey();
    simBadge.textContent = simDone ? "✓ Feito hoje" : "3 falas";
    simBadge.classList.toggle("done", simDone);
  }
  var reviewBadge = document.getElementById("review-badge");
  if(reviewBadge){
    var due = dueCount();
    reviewBadge.textContent = due > 0
      ? due + (due === 1 ? " carta vencida hoje" : " cartas vencidas hoje")
      : "Em dia ✓";
    reviewBadge.classList.toggle("done", due === 0);
  }
}

/* Painel de retenção: XP dos últimos 14 dias + precisão por habilidade.
   Os dados vêm do dailyLog/skillStats salvos neste aparelho. */
function renderRetention(){
  var el = document.getElementById("retention");
  if(!el) return;
  var days = [];
  for(var i=13;i>=0;i--){
    var d = new Date(); d.setDate(d.getDate() - i);
    var key = dateKey(d);
    var entry = state.dailyLog[key];
    var xp = entry ? entry.xp : 0;
    if(i === 0) xp = Math.max(xp, state.xpDate === key ? state.xpToday : 0);
    days.push({ key:key, xp:xp });
  }
  var maxXp = Math.max.apply(null, days.map(function(d){ return d.xp; }).concat([DAILY_GOAL_XP]));
  var W = 560, H = 150, base = 122, slot = W / 14, barW = Math.floor(slot * 0.58);
  var bars = days.map(function(d, idx){
    var h = d.xp > 0 ? Math.max(4, Math.round((d.xp / maxXp) * 92)) : 2;
    var x = Math.round(idx * slot + (slot - barW) / 2);
    var today = idx === 13;
    return '<rect x="' + x + '" y="' + (base - h) + '" width="' + barW + '" height="' + h + '" rx="4" fill="' +
        (today ? "#ffd23f" : d.xp > 0 ? "#2fbf71" : "#2a3550") + '"><title>' + shortDate(d.key) + ": " + d.xp + ' XP</title></rect>' +
      (d.xp > 0 ? '<text x="' + (x + barW/2) + '" y="' + (base - h - 5) + '" text-anchor="middle" font-size="10" font-weight="800" fill="#a7b6d6">' + d.xp + '</text>' : "") +
      (idx % 2 === 1 || today
        ? '<text x="' + (x + barW/2) + '" y="' + (base + 17) + '" text-anchor="middle" font-size="9.5" font-weight="700" fill="#7c8db3">' + shortDate(d.key) + '</text>'
        : "");
  }).join("");
  var goalY = base - Math.round((DAILY_GOAL_XP / maxXp) * 92);
  var chart = '<svg class="xp-chart" viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="Gráfico de XP dos últimos 14 dias">' +
    '<line x1="0" y1="' + goalY + '" x2="' + W + '" y2="' + goalY + '" stroke="#ffd23f" stroke-width="1" stroke-dasharray="5 5" opacity="0.65"/>' +
    '<text x="' + (W - 4) + '" y="' + (goalY - 5) + '" text-anchor="end" font-size="10" font-weight="800" fill="#ffd23f">meta ' + DAILY_GOAL_XP + ' XP</text>' +
    bars +
    '<line x1="0" y1="' + base + '" x2="' + W + '" y2="' + base + '" stroke="#26365c" stroke-width="2"/></svg>';

  var skillRows = SKILLS.map(function(s){
    var st = state.skillStats[s[0]] || { answered:0, correct:0 };
    var pct = st.answered ? Math.round((st.correct / st.answered) * 100) : 0;
    return '<div class="skill-row"><span class="sname">' + s[1] + '</span>' +
      '<span class="skill-bar"><i style="width:' + pct + '%"></i></span>' +
      '<span class="sval">' + (st.answered ? pct + "% · " + st.correct + "/" + st.answered : "sem treino ainda") + '</span></div>';
  }).join("");
  var studiedDays = Object.keys(state.dailyLog).filter(function(k){
    var e = state.dailyLog[k];
    return e && (e.xp > 0 || e.answered > 0);
  }).length;

  el.innerHTML =
    '<h2>📈 Seu histórico de estudos</h2>' +
    '<p class="sub">' + (studiedDays
      ? studiedDays + (studiedDays === 1 ? " dia registrado" : " dias registrados") + " neste aparelho. Baixe o CSV e analise sua curva de retenção no Python, SQL ou BI."
      : "Jogue um desafio ou faça a revisão do dia: seu XP diário e a precisão por habilidade aparecem aqui.") + '</p>' +
    '<div class="retention-grid">' +
      '<div><h3>XP — ÚLTIMOS 14 DIAS</h3>' + chart + '</div>' +
      '<div><h3>PRECISÃO POR HABILIDADE</h3>' + skillRows + '</div>' +
    '</div>' +
    '<div class="cta-row" style="margin-bottom:2px">' +
      '<button type="button" class="backup-btn" id="btn-csv" title="Baixar o histórico diário em CSV, uma linha por dia">⬇ CSV por dia</button>' +
      '<button type="button" class="backup-btn" id="btn-csv-attempts" title="Baixar cada tentativa em CSV, uma linha por resposta">⬇ CSV de tentativas</button>' +
    '</div>' +
    '<p class="key-hint">No PC: <kbd>1</kbd>–<kbd>4</kbd> respondem, <kbd>R</kbd> ou <kbd>Espaço</kbd> repetem o áudio, <kbd>Enter</kbd> avança.</p>';
  var csvBtn = document.getElementById("btn-csv");
  if(csvBtn) csvBtn.addEventListener("click", exportCsv);
  var attBtn = document.getElementById("btn-csv-attempts");
  if(attBtn) attBtn.addEventListener("click", exportAttemptsCsv);
}
var toastTimer = null;
function toast(msg){
  var t = document.getElementById("toast");
  t.textContent = msg; t.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(function(){ t.classList.remove("show"); }, 3200);
}
function esc(s){
  return String(s).replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;");
}
function showScreen(id){
  document.querySelectorAll(".screen").forEach(function(s){ s.classList.remove("active"); });
  document.getElementById(id).classList.add("active");
  window.scrollTo(0,0);
}
function starsHtml(n){
  var out = "";
  for(var i=1;i<=3;i++) out += (i<=n ? "★" : '<span class="off">★</span>');
  return out;
}

/* =====================================================================
   TELA: MAPA DE FASES
   ===================================================================== */
function renderMap(){
  var map = document.getElementById("map");
  map.innerHTML = PHASES.map(function(p){
    var locked = p.id > state.unlocked;
    var res = state.results[p.id];
    var meta = "";
    if(locked){
      meta = '<span class="chip">🔒 Conclua a fase anterior com 70%</span>';
    }else if(res){
      meta = '<span class="chip done">✓ Concluída · melhor: ' + res.best + '%</span>' +
             '<span class="stars" aria-label="' + res.stars + ' de 3 estrelas">' + starsHtml(res.stars) + '</span>' +
             '<span class="chip">Jogar de novo</span>';
    }else{
      meta = '<span class="chip">▶ ' + p.vocab.length + ' cards de estudo</span><span class="chip">9 desafios</span><span class="chip">❤❤❤</span>';
    }
    return '<div class="phase-row">' +
      '<button type="button" class="node' + (locked ? " locked" : "") + '" data-phase="' + p.id + '" ' +
        'style="background:linear-gradient(145deg,' + p.color + ',' + p.color + 'bb)" ' +
        'aria-label="Fase ' + p.id + ': ' + esc(p.title) + (locked ? " (bloqueada)" : "") + '">' +
        (locked ? "🔒" : esc(p.icon)) +
        '<span class="lvl">FASE ' + p.id + ' · ' + p.level + '</span></button>' +
      '<button type="button" class="phase-card' + (locked ? " locked" : "") + '" data-phase="' + p.id + '">' +
        '<h3>' + esc(p.title) + '</h3><p>' + esc(p.desc) + '</p>' +
        '<span class="phase-meta">' + meta + '</span>' +
      '</button></div>';
  }).join("");
  map.querySelectorAll("[data-phase]").forEach(function(el){
    el.addEventListener("click", function(){ openPhase(Number(el.getAttribute("data-phase")), el); });
  });
}

function openPhase(id, el){
  if(id > state.unlocked){
    if(el){ el.classList.remove("shake"); void el.offsetWidth; el.classList.add("shake"); }
    toast("Fase bloqueada: termine a fase " + (id-1) + " com pelo menos 70% de acertos para liberar.");
    soundNo();
    return;
  }
  state.phase = PHASES[id-1];
  renderStudy();
  showScreen("screen-study");
}

/* =====================================================================
   TELA: ESTUDO (cards clicáveis com áudio normal e lento)
   ===================================================================== */
/* Extrai o comentário em inglês do código para ser falado ao tocar nele */
function codeComment(code){
  var lines = code.split("\n");
  for(var i=0;i<lines.length;i++){
    var m = lines[i].match(/(?:#|--)\s*(.+)$/);
    if(m) return m[1].trim();
  }
  return code;
}
/* Linha de tradução que fica sempre logo abaixo do inglês */
function translationLine(text){
  if(!text) return "";
  return '<span class="tr-line"><span class="tr-label">Tradução:</span> ' + esc(text) + '</span>';
}
function exampleButton(v, extraStyle){
  var tr = TRANSLATIONS[v[0]] || {};
  return '<button type="button" class="example" data-say="' + esc(v[3]) + '"' +
    (extraStyle ? ' style="' + extraStyle + '"' : "") + '>' +
    '<span class="tag">Exemplo real · toque para ouvir</span>' + esc(v[3]) +
    translationLine(tr.examplePt) + '</button>';
}
function codeButton(v, extraStyle){
  var tr = TRANSLATIONS[v[0]] || {};
  return '<button type="button" class="codeblock" data-say="' + esc(codeComment(v[4])) + '"' +
    ' title="Toque para ouvir o comentário em inglês"' +
    (extraStyle ? ' style="' + extraStyle + '"' : "") + '>' + esc(v[4]) +
    translationLine(tr.codePt) + '</button>';
}
function tokenHtml(tok){
  var pt = TOKEN_PT[tok.toLowerCase().replace(/[^a-z]/g, "")];
  return '<span>' + esc(tok) + '</span>' + (pt ? '<span class="token-pt">' + esc(pt) + '</span>' : "");
}
function renderStudy(){
  var p = state.phase;
  var cards = p.vocab.map(function(v){
    var en=v[0], phon=v[1], pt=v[2];
    return '<article class="vcard">' +
      '<div class="word-row"><div>' +
        '<button type="button" class="word" data-say="' + esc(en) + '" title="Toque para ouvir">' + esc(en) + '</button>' +
        '<div class="pt">' + esc(pt) + '</div>' +
        '<div class="phon">/' + esc(phon) + '/</div>' +
      '</div></div>' +
      '<div class="listen-row">' +
        '<button type="button" class="listen" data-say="' + esc(en) + '" data-rate="1">' + SPK + ' Ouvir</button>' +
        '<button type="button" class="listen slow" data-say="' + esc(en) + '" data-rate="0.75">' + SPK + ' 🐢 Pausado</button>' +
        '<button type="button" class="listen mic" data-speak-check="' + esc(en) + '" data-phase="' + p.id + '" title="Fale a palavra e o app confere sua pronúncia">🎤 Falar</button>' +
      '</div>' +
      masteryHtml(p.id, en) +
      exampleButton(v) +
      codeButton(v) +
    '</article>';
  }).join("");

  document.getElementById("screen-study").innerHTML =
    '<button type="button" class="back" id="study-back">← Voltar ao mapa</button>' +
    '<div class="screen-head">' +
      '<div class="kicker" style="color:' + p.color + '">Fase ' + p.id + ' · Nível ' + p.level + ' · Estudo</div>' +
      '<h2>' + esc(p.title) + '</h2>' +
      '<p>' + esc(p.desc) + ' Toque em cada palavra, frase ou código para ouvir em inglês — a tradução fica sempre logo abaixo. Quando estiver pronto, encare os 9 desafios — você tem 3 corações e precisa de 70% para avançar.</p>' +
    '</div>' +
    '<div class="cta-row"><button type="button" class="btn" id="btn-start">▶ Começar o desafio (9 perguntas)</button>' +
    '<button type="button" class="btn ghost" id="btn-match">🧩 Pares rápidos</button></div>' +
    '<div class="cards">' + cards + '</div>' +
    '<div class="cta-row"><button type="button" class="btn" id="btn-start2">▶ Começar o desafio</button></div>';

  document.getElementById("study-back").addEventListener("click", function(){ renderMap(); showScreen("screen-map"); });
  document.getElementById("btn-start").addEventListener("click", startGame);
  document.getElementById("btn-start2").addEventListener("click", startGame);
  document.getElementById("btn-match").addEventListener("click", startMatch);
}

/* =====================================================================
   JOGO — monta a fila misturando quiz, escuta e construtor de frases
   ===================================================================== */
function shuffleSeeded(arr, seed){
  var a = arr.slice(), s = seed;
  for(var i=a.length-1;i>0;i--){
    s = (s * 9301 + 49297) % 233280;
    var j = Math.floor((s / 233280) * (i+1));
    var t = a[i]; a[i] = a[j]; a[j] = t;
  }
  if(a.join(" ") === arr.join(" ") && a.length > 1){ a.push(a.shift()); }
  return a;
}

/* Embaralha as alternativas e remapeia a resposta certa.
   Sem isso, o quiz fixo era previsível (quase sempre B, nunca D). */
function shuffleOptions(item, seed){
  var pairs = item.options.map(function(opt, i){ return { opt:opt, right:i === item.answer }; });
  pairs = shuffleSeeded(pairs, seed);
  item.options = pairs.map(function(x){ return x.opt; });
  item.answer = pairs.map(function(x){ return x.right; }).indexOf(true);
  return item;
}
function buildQueue(p){
  var attempt = state.attempts[p.id] || 0;
  /* Escuta gerada do vocabulário (gira a cada tentativa) */
  var listening = [0,1].map(function(n){
    var idx = (1 + n*3 + attempt*2) % p.vocab.length;
    var v = p.vocab[idx];
    var wrong = [2,5,8].map(function(off){ return p.vocab[(idx+off) % p.vocab.length][2]; });
    var options = wrong.slice();
    var pos = (p.id + n + attempt) % 4;
    options.splice(pos, 0, v[2]);
    return shuffleOptions({ type:"listening", say:v[0], vocabEn:v[0], options:options, answer:pos,
      why:"Você ouviu “" + v[0] + "” (/" + v[1] + "/), que significa: " + v[2] + "." },
      p.id * 101 + attempt * 17 + n * 7 + 3);
  });
  /* Complete a frase (fill in the blank — Julia/Lexora): some a palavra do exemplo */
  var fill = (function(){
    for(var t=0;t<p.vocab.length;t++){
      var idx = (3 + attempt + t) % p.vocab.length;
      var v = p.vocab[idx];
      var word = v[0].split(" ")[0].replace(/[^A-Za-z]/g,"");
      var re = new RegExp("\\b" + word + "\\b", "i");
      if(word.length > 2 && re.test(v[3])){
        var wrong = [1,4,7].map(function(off){ return p.vocab[(idx+off) % p.vocab.length][0]; });
        var options = wrong.slice();
        var pos = (p.id + attempt + 1) % 4;
        options.splice(pos, 0, v[0]);
        return shuffleOptions({ type:"fill", q:"Complete a frase com a palavra certa:",
          code:v[3].replace(re, "______"), sayFull:v[3], vocabEn:v[0],
          options:options, answer:pos,
          why:"A frase completa é: “" + v[3] + "” Tradução: " +
            ((TRANSLATIONS[v[0]] || {}).examplePt || v[2]) +
            " — " + v[0] + " significa " + v[2] + "." },
          p.id * 103 + attempt * 19 + 5);
      }
    }
    return null;
  })();
  /* Tradução reversa (reverse — Lexora): português -> inglês */
  var reverse = (function(){
    var idx = (6 + attempt*3) % p.vocab.length;
    var v = p.vocab[idx];
    var wrong = [1,4,7].map(function(off){ return p.vocab[(idx+off) % p.vocab.length][0]; });
    var options = wrong.slice();
    var pos = (p.id + attempt + 2) % 4;
    options.splice(pos, 0, v[0]);
    return shuffleOptions({ type:"reverse", q:"Como se diz em inglês?", code:"“" + v[2] + "”",
      sayFull:v[0], vocabEn:v[0], options:options, answer:pos,
      why:"“" + v[2] + "” em inglês é " + v[0] + " (/" + v[1] + "/). Exemplo: “" + v[3] +
        "” Tradução: " + ((TRANSLATIONS[v[0]] || {}).examplePt || "") },
      p.id * 107 + attempt * 23 + 11);
  })();
  /* Detetive de erros: ache a linha com problema (cenário gira por tentativa) */
  var edList = ERROR_DETECTIVE[p.id] || [];
  var ed = edList.length ? edList[attempt % edList.length]
    : { lines:["print('hello')"], answer:0, why:"Sem cenário nesta fase." };
  var detective = { type:"detective", q:"Detetive de erros: qual linha tem o problema (ou merece sua atenção)?",
    options:ed.lines, answer:ed.answer, why:ed.why, monoOptions:true };
  /* Quiz e construtor giram entre todas as perguntas a cada tentativa */
  var quizAll = p.quiz.map(function(q, qi){
    return shuffleOptions(
      {type:"quiz", q:q.q, code:q.code||null, options:q.options.slice(), answer:q.answer, why:q.why},
      p.id * 109 + attempt * 29 + qi * 13 + 7);
  });
  var quiz = [quizAll[attempt % quizAll.length], quizAll[(attempt+2) % quizAll.length]];
  var builderAll = p.builder.map(function(b, i){
    return { type:"builder", tokens:b.tokens, shuffled:shuffleSeeded(b.tokens, p.id*17 + i*31 + 7 + attempt*13), pt:b.pt, why:b.why };
  });
  var builder = [builderAll[attempt % builderAll.length], builderAll[(attempt+1) % builderAll.length]];
  /* 9 desafios misturando os 6 tipos */
  return [quiz[0], listening[0], fill, builder[0], detective, reverse, quiz[1], builder[1], listening[1]];
}

function startGame(){
  state.queue = buildQueue(state.phase);
  state.attempts[state.phase.id] = (state.attempts[state.phase.id] || 0) + 1;
  saveProgress(); /* a rotação das perguntas também persiste */
  state.qIndex = 0;
  state.hearts = 3;
  state.correct = 0;
  showScreen("screen-game");
  renderQuestion();
}

function heartsHtml(){
  var out = "";
  for(var i=0;i<3;i++) out += '<span class="' + (i < state.hearts ? "on" : "off") + '">♥</span>';
  return out;
}

function renderQuestion(){
  state.answered = false;
  var p = state.phase, item = state.queue[state.qIndex];
  var total = state.queue.length;
  var pct = Math.round((state.qIndex / total) * 100);
  var head =
    '<div class="game-top">' +
      '<button type="button" class="quit" id="btn-quit" aria-label="Sair do desafio">✕</button>' +
      '<div class="progress" role="progressbar" aria-valuenow="' + pct + '" aria-valuemin="0" aria-valuemax="100"><i style="width:' + pct + '%"></i></div>' +
      '<div class="hearts" aria-label="' + state.hearts + ' corações restantes">' + heartsHtml() + '</div>' +
    '</div>' +
    '<p class="qsub" style="margin-top:10px">Fase ' + p.id + ' · ' + p.level + ' — pergunta ' + (state.qIndex+1) + ' de ' + total + '</p>';

  var body = "";
  if(item.type === "quiz" || item.type === "fill" || item.type === "reverse" || item.type === "detective"){
    var labels = { quiz:"Quiz · interprete", fill:"Complete a frase", reverse:"Tradução reversa · PT → EN", detective:"Detetive de erros" };
    body = '<div class="qtype">' + labels[item.type] + '</div>' +
      '<h2 class="qtitle">' + esc(item.q) + '</h2>' +
      (item.code
        ? (item.type === "quiz"
            ? '<button type="button" class="codeblock qcode" data-say="' + esc(codeComment(item.code)) + '" title="Toque para ouvir o comentário">' + esc(item.code) + '</button>'
            : '<div class="codeblock qcode">' + esc(item.code) +
              /* Complete a frase: tradução da frase logo abaixo do inglês */
              (item.type === "fill" && TRANSLATIONS[item.vocabEn]
                ? translationLine(TRANSLATIONS[item.vocabEn].examplePt) : "") +
              '</div>')
        : "") +
      optionsHtml(item);
  }else if(item.type === "listening"){
    body = '<div class="qtype">Listening · escuta</div>' +
      '<h2 class="qtitle">Ouça em inglês e escolha a tradução correta</h2>' +
      '<button type="button" class="big-listen" data-say="' + esc(item.say) + '">' +
        '<span class="spk" aria-hidden="true">' + SPK + '</span>' +
        '<span><b>Toque para ouvir</b><span>Pode repetir quantas vezes quiser</span></span></button>' +
      '<div class="listen-row" style="margin-top:12px">' +
        '<button type="button" class="listen slow" data-say="' + esc(item.say) + '" data-rate="0.75">' + SPK + ' Ouvir pausado, trecho por trecho</button></div>' +
      optionsHtml(item);
  }else{ /* builder */
    body = '<div class="qtype">Construtor de frases</div>' +
      '<h2 class="qtitle">Monte a frase em inglês</h2>' +
      '<p class="qsub">“' + esc(item.pt) + '” — toque nos blocos na ordem certa. Toque num bloco montado para devolver.</p>' +
      '<div class="tray" id="tray"><span class="placeholder">Sua frase aparece aqui…</span></div>' +
      '<div class="bank" id="bank">' + item.shuffled.map(function(tok, i){
          return '<button type="button" class="token" data-bank="' + i + '">' + tokenHtml(tok) + '</button>';
        }).join("") + '</div>' +
      '<div class="cta-row">' +
        '<button type="button" class="btn ghost" id="btn-hear-mine">' + SPK + ' Ouvir minha frase</button>' +
        '<button type="button" class="btn blue" id="btn-check" disabled>Verificar</button>' +
      '</div>';
  }

  document.getElementById("screen-game").innerHTML = head + body +
    '<div class="feedback" id="feedback" aria-live="polite"></div>';

  document.getElementById("btn-quit").addEventListener("click", function(){
    toast("Desafio encerrado. Seu XP e fases liberadas estão salvos neste aparelho.");
    renderMap(); showScreen("screen-map");
  });

  if(item.type === "builder") wireBuilder(item);
  else wireOptions(item);
}

function optionsHtml(item){
  var letters = ["A","B","C","D"];
  return '<div class="options">' + item.options.map(function(opt, i){
    return '<button type="button" class="opt" data-opt="' + i + '">' +
      '<span class="letter">' + letters[i] + '</span><span' + (item.monoOptions ? ' class="mono-opt"' : '') + '>' + esc(opt) + '</span></button>';
  }).join("") + '</div>';
}

function wireOptions(item){
  document.querySelectorAll("[data-opt]").forEach(function(btn){
    btn.addEventListener("click", function(){
      if(state.answered) return;
      var chosen = Number(btn.getAttribute("data-opt"));
      var ok = chosen === item.answer;
      document.querySelectorAll("[data-opt]").forEach(function(b){
        b.disabled = true;
        var i = Number(b.getAttribute("data-opt"));
        if(i === item.answer) b.classList.add("correct");
        else if(i === chosen) b.classList.add("wrong");
      });
      if(item.type === "listening") speak(item.say);
      if(item.sayFull) speak(item.sayFull);
      /* Repetição espaçada: acertou sobe de caixa, errou volta à primeira */
      if(item.vocabEn) bumpBox(state.phase.id, item.vocabEn, ok ? 1 : -5);
      if(!ok) recordError({ type:item.type, phaseId:state.phase.id, vocabEn:item.vocabEn || null,
        q:item.q || (item.type === "listening" ? "Ouça e escolha a tradução" : null),
        code:item.code || null, options:item.options, answer:item.answer, why:item.why,
        say:item.say || item.sayFull || null, monoOptions:!!item.monoOptions });
      finishAnswer(ok, item.why,
        item.type === "listening" ? "listening"
        : item.type === "detective" ? "detective" : "translation",
        item.vocabEn || item.q || item.type);
    });
  });
}

function wireBuilder(item){
  var trayTokens = []; /* índices do banco, na ordem montada */
  var tray = document.getElementById("tray");
  var check = document.getElementById("btn-check");

  function redraw(){
    if(trayTokens.length === 0){
      tray.innerHTML = '<span class="placeholder">Sua frase aparece aqui…</span>';
    }else{
      tray.innerHTML = trayTokens.map(function(bi){
        return '<button type="button" class="token in-tray" data-tray="' + bi + '">' + tokenHtml(item.shuffled[bi]) + '</button>';
      }).join("");
      tray.querySelectorAll("[data-tray]").forEach(function(el){
        el.addEventListener("click", function(){
          if(state.answered) return;
          var bi = Number(el.getAttribute("data-tray"));
          trayTokens = trayTokens.filter(function(x){ return x !== bi; });
          document.querySelector('[data-bank="' + bi + '"]').classList.remove("used");
          redraw();
        });
      });
    }
    check.disabled = trayTokens.length !== item.tokens.length;
  }
  document.querySelectorAll("[data-bank]").forEach(function(el){
    el.addEventListener("click", function(){
      if(state.answered) return;
      var bi = Number(el.getAttribute("data-bank"));
      trayTokens.push(bi);
      el.classList.add("used");
      redraw();
    });
  });
  document.getElementById("btn-hear-mine").addEventListener("click", function(){
    if(trayTokens.length === 0){ toast("Monte pelo menos um bloco para ouvir sua frase."); return; }
    speak(trayTokens.map(function(bi){ return item.shuffled[bi]; }).join(" "));
  });
  check.addEventListener("click", function(){
    if(state.answered) return;
    var mine = trayTokens.map(function(bi){ return item.shuffled[bi]; }).join(" ");
    var ok = mine === item.tokens.join(" ");
    document.querySelectorAll(".token").forEach(function(el){ el.disabled = true; });
    check.disabled = true;
    speak(item.tokens.join(" "));
    if(!ok) recordError({ type:"phrase", phaseId:state.phase.id,
      en:item.tokens.join(" "), pt:item.pt, why:item.why });
    finishAnswer(ok, (ok ? "“" + item.tokens.join(" ") + "” " : "A ordem certa é: “" + item.tokens.join(" ") + "”. ") +
      "Tradução: " + item.pt + " " + item.why, "builder", item.tokens.join(" "));
  });
  redraw();
}

/* Feedback imediato + XP/corações/sequência */
function finishAnswer(ok, why, skill, label){
  logAnswer(skill, ok, label, state.phase ? state.phase.id : "");
  state.answered = true;
  state.totalAnswered++;
  if(ok) state.totalCorrect++;
  var gained = 0;
  if(ok){
    state.correct++;
    state.streak++;
    state.bestStreak = Math.max(state.bestStreak, state.streak);
    gained = 10 + (state.streak % 3 === 0 ? 5 : 0); /* bônus a cada 3 acertos seguidos */
    state.xp += gained;
    soundOk();
  }else{
    state.hearts--;
    state.streak = 0;
    soundNo();
  }
  renderStats();

  var heartsEl = document.querySelector(".hearts");
  if(heartsEl){ heartsEl.innerHTML = heartsHtml(); heartsEl.setAttribute("aria-label", state.hearts + " corações restantes"); }
  var bar = document.querySelector(".progress i");
  if(bar) bar.style.width = Math.round(((state.qIndex+1) / state.queue.length) * 100) + "%";

  var last = state.qIndex === state.queue.length - 1;
  var fb = document.getElementById("feedback");
  fb.className = "feedback show " + (ok ? "ok" : "no");
  fb.innerHTML =
    '<h3>' + (ok ? "✓ Correto! +" + gained + " XP" + (state.streak >= 3 ? " · sequência de " + state.streak + " 🔥" : "")
                 : "✗ Não foi dessa vez" + (state.hearts > 0 ? " · restam " + state.hearts + " ♥" : " · sem corações")) + '</h3>' +
    '<p>' + esc(why) + '</p>' +
    '<button type="button" class="btn" id="btn-next">' +
      (state.hearts <= 0 ? "Ver resultado" : last ? "Ver resultado" : "Continuar →") + '</button>';
  document.getElementById("btn-next").addEventListener("click", nextStep);
  fb.scrollIntoView({behavior:"smooth", block:"nearest"});
}

function nextStep(){
  if(state.hearts <= 0){ renderResult(false); return; }
  if(state.qIndex < state.queue.length - 1){
    state.qIndex++;
    renderQuestion();
    window.scrollTo(0,0);
  }else{
    renderResult(true);
  }
}

/* =====================================================================
   TELA: RESULTADO (70% libera a próxima fase)
   ===================================================================== */
function renderResult(finished){
  var p = state.phase, total = state.queue.length;
  var pct = Math.round((state.correct / total) * 100);
  var passed = finished && pct >= 70;
  var stars = pct >= 95 ? 3 : pct >= 85 ? 2 : passed ? 1 : 0;
  var unlockedNow = false;

  if(passed){
    var prev = state.results[p.id];
    state.results[p.id] = {
      best: Math.max(pct, prev ? prev.best : 0),
      stars: Math.max(stars, prev ? prev.stars : 0)
    };
    if(p.id === state.unlocked && p.id < PHASES.length){
      state.unlocked = p.id + 1;
      unlockedNow = true;
    }
  }
  saveProgress(); /* estrelas e fase liberada ficam salvas na hora */
  var isLast = p.id === PHASES.length;
  var title, msg;
  if(passed && isLast){
    title = "🏆 Jornada completa, Data Engineer!";
    msg = "Você concluiu as " + PHASES.length + " fases, do A1 ao C1 com SQL analítico, KPIs e Power BI. Agora é praticar em voz alta: repita as frases da daily, leia erros sem traduzir e apresente seus dashboards em inglês.";
  }else if(passed){
    title = "Fase " + p.id + " concluída!";
    msg = unlockedNow
      ? "Você atingiu " + pct + "% e desbloqueou a Fase " + (p.id+1) + " (" + PHASES[p.id].level + " — " + PHASES[p.id].title + ")."
      : "Você atingiu " + pct + "%. Continue revisando para pegar as 3 estrelas.";
  }else if(!finished){
    title = "Sem corações 💔";
    msg = "Você acertou " + state.correct + " de " + total + " antes de perder os 3 corações. Volte aos cards de estudo, ouça cada palavra no modo pausado e tente de novo — errar aqui é o treino.";
  }else{
    title = "Quase lá!";
    msg = "Você fez " + pct + "% e precisa de pelo menos 70% para avançar. Revise os cards e tente novamente.";
  }

  document.getElementById("screen-result").innerHTML =
    '<div class="result">' +
      '<div class="big-stars" aria-label="' + stars + ' de 3 estrelas">' + starsHtml(stars) + '</div>' +
      '<h2>' + esc(title) + '</h2><p>' + esc(msg) + '</p>' +
      '<div class="result-stats">' +
        '<div class="rstat"><b>' + pct + '%</b><span>ACERTOS (' + state.correct + '/' + total + ')</span></div>' +
        '<div class="rstat"><b>' + state.xp + ' XP</b><span>NÍVEL ' + levelInfo(state.xp).n + ' · ' + esc(levelInfo(state.xp).title) + '</span></div>' +
        '<div class="rstat"><b>' + state.bestStreak + ' 🔥</b><span>MELHOR SEQUÊNCIA</span></div>' +
      '</div>' +
      '<div class="cta-row">' +
        (passed && !isLast ? '<button type="button" class="btn" id="res-next">▶ Fase ' + (p.id+1) + ': ' + esc(PHASES[p.id].title) + '</button>' : "") +
        '<button type="button" class="btn ' + (passed && !isLast ? "ghost" : "") + '" id="res-retry">↺ Jogar esta fase de novo</button>' +
      '</div>' +
      '<div class="cta-row">' +
        '<button type="button" class="btn ghost" id="res-study">Estudar os cards</button>' +
        '<button type="button" class="btn ghost" id="res-map">Voltar ao mapa</button>' +
      '</div>' +
    '</div>';

  if(passed) beep([660, 880, 1100]);
  showScreen("screen-result");
  document.getElementById("res-retry").addEventListener("click", startGame);
  document.getElementById("res-study").addEventListener("click", function(){ renderStudy(); showScreen("screen-study"); });
  document.getElementById("res-map").addEventListener("click", function(){ renderMap(); showScreen("screen-map"); });
  var nextBtn = document.getElementById("res-next");
  if(nextBtn) nextBtn.addEventListener("click", function(){ openPhase(p.id + 1); });
}

/* =====================================================================
   REVISÃO INTELIGENTE — repetição espaçada (LibreLingo/Anki/Lexora)
   Palavras fracas primeiro; "ainda não sei" volta na mesma sessão.
   ===================================================================== */
function startReview(force){
  var due = [], fresh = [], upcoming = [];
  PHASES.forEach(function(p){
    if(p.id > state.unlocked) return;
    p.vocab.forEach(function(v){
      var m = getMastery(p.id, v[0]);
      var item = { phase:p, v:v, box:m.box, nextReview:m.nextReview };
      if(m.attempts === 0) fresh.push(item);
      else if(m.nextReview <= todayKey()) due.push(item);
      else upcoming.push(item);
    });
  });
  /* Vencidas primeiro (mais atrasada e caixa menor na frente),
     depois palavras novas. Dominada e em dia não trava a fila. */
  due.sort(function(a,b){
    if(a.nextReview !== b.nextReview) return a.nextReview < b.nextReview ? -1 : 1;
    return a.box - b.box;
  });
  fresh.sort(function(a,b){ return a.phase.id - b.phase.id; });
  upcoming.sort(function(a,b){
    if(a.nextReview !== b.nextReview) return a.nextReview < b.nextReview ? -1 : 1;
    return a.box - b.box;
  });
  state.reviewQueue = due.concat(fresh).slice(0, 12);
  if(state.reviewQueue.length === 0 && force === true)
    state.reviewQueue = upcoming.slice(0, 12);
  state.reviewDone = 0;
  state.reviewTotal = state.reviewQueue.length;
  showScreen("screen-review");
  renderReviewCard(false);
}
function renderReviewCard(revealed){
  var el = document.getElementById("screen-review");
  if(state.reviewQueue.length === 0){
    var nothingDue = state.reviewTotal === 0;
    var nextDate = nextReviewDate();
    el.innerHTML =
      '<button type="button" class="back" id="rev-back">← Voltar ao mapa</button>' +
      '<div class="result"><div class="big-stars">★★★</div>' +
      '<h2>' + (nothingDue ? "Nada vencido hoje 🎉" : "Revisão concluída!") + '</h2>' +
      '<p>' + (nothingDue
        ? "Todas as palavras que você já viu estão em dia" + (nextDate ? " — a próxima vence em " + shortDate(nextDate) + "." : ".") +
          " Jogue uma fase para aprender palavras novas, ou revise mesmo assim as que voltam mais cedo."
        : 'Você revisou ' + state.reviewTotal + ' palavras. As que você marcou “eu sei” subiram de caixa e voltam em 1, 3, 7, 14 ou 30 dias; as outras vencem hoje de novo. É assim que a memória fixa.') + '</p>' +
      '<div class="cta-row"><button type="button" class="btn" id="rev-again">' +
        (nothingDue ? "↺ Revisar mesmo assim" : "↺ Revisar de novo") + '</button>' +
      '<button type="button" class="btn ghost" id="rev-map">Voltar ao mapa</button></div></div>';
    document.getElementById("rev-back").addEventListener("click", goMap);
    document.getElementById("rev-map").addEventListener("click", goMap);
    document.getElementById("rev-again").addEventListener("click", function(){ startReview(true); });
    return;
  }
  var item = state.reviewQueue[0], p = item.phase, v = item.v;
  var pct = Math.round((state.reviewDone / Math.max(1, state.reviewTotal)) * 100);
  el.innerHTML =
    '<button type="button" class="back" id="rev-back">← Voltar ao mapa</button>' +
    '<div class="screen-head"><div class="kicker" style="color:var(--blue)">Revisão inteligente · repetição espaçada</div>' +
    '<h2>Você lembra desta?</h2>' +
    '<p>Restam ' + state.reviewQueue.length + ' na fila · Fase ' + p.id + ' (' + p.level + ') · ' + masteryHtml(p.id, v[0]) + '</p></div>' +
    '<div class="progress" style="margin-top:14px"><i style="width:' + pct + '%"></i></div>' +
    '<div class="flash">' +
      '<button type="button" class="fword" data-say="' + esc(v[0]) + '" title="Toque para ouvir">' + esc(v[0]) + '</button>' +
      '<div class="fphon">/' + esc(v[1]) + '/</div>' +
      '<div class="listen-row" style="justify-content:center;margin-top:14px">' +
        '<button type="button" class="listen" data-say="' + esc(v[0]) + '" data-rate="1">' + SPK + ' Ouvir</button>' +
        '<button type="button" class="listen slow" data-say="' + esc(v[0]) + '" data-rate="0.75">' + SPK + ' 🐢 Pausado</button>' +
        '<button type="button" class="listen mic" data-speak-check="' + esc(v[0]) + '" data-phase="' + p.id + '">🎤 Falar</button>' +
      '</div>' +
      (revealed
        ? '<div class="fback"><div class="pt">' + esc(v[2]) + '</div>' +
          exampleButton(v, "margin-top:14px") +
          codeButton(v, "margin-top:10px") + '</div>' +
          '<div class="grade-row">' +
            '<button type="button" class="btn red" id="rev-no">↩ Ainda não sei</button>' +
            '<button type="button" class="btn" id="rev-yes">✓ Eu sei (+5 XP)</button>' +
          '</div>'
        : '<div class="grade-row"><button type="button" class="btn blue" id="rev-show">Mostrar a tradução</button></div>') +
    '</div>';
  document.getElementById("rev-back").addEventListener("click", goMap);
  if(!revealed){
    document.getElementById("rev-show").addEventListener("click", function(){ renderReviewCard(true); });
  }else{
    document.getElementById("rev-yes").addEventListener("click", function(){
      logAnswer("review", true, v[0], p.id);
      bumpBox(p.id, v[0], 1);
      state.xp += 5; state.reviewDone++;
      state.reviewQueue.shift();
      soundOk(); renderStats(); renderReviewCard(false);
    });
    document.getElementById("rev-no").addEventListener("click", function(){
      logAnswer("review", false, v[0], p.id);
      recordError({ type:"phrase", phaseId:p.id, vocabEn:v[0], en:v[0], pt:v[2],
        why:"Revisão: " + v[0] + " — " + v[2] });
      bumpBox(p.id, v[0], -5); /* volta à caixa 0, vence hoje */
      var again = state.reviewQueue.shift();
      /* Reaparece ainda nesta sessão, algumas cartas depois (Lexora: missed return) */
      state.reviewQueue.splice(Math.min(3, state.reviewQueue.length), 0, again);
      state.reviewTotal++;
      soundNo(); renderStats(); renderReviewCard(false);
      toast("Sem problema: “" + v[0] + "” volta daqui a pouco nesta revisão.");
    });
  }
}
function goMap(){
  if(typeof stopDailyTimer === "function") stopDailyTimer();
  renderMap(); renderStats(); showScreen("screen-map");
}

/* =====================================================================
   PARES RÁPIDOS — vocabulary pairs (FreeLingo/Lexora)
   ===================================================================== */
function startMatch(){
  var p = state.phase;
  var attempt = state.attempts[p.id] || 0;
  var picked = shuffleSeeded(p.vocab, p.id*41 + attempt*7).slice(0, 5);
  var left = shuffleSeeded(picked, p.id*43 + attempt);
  var right = shuffleSeeded(picked, p.id*47 + attempt*3);
  var selLeft = null, selRight = null, matched = 0, errors = 0;
  var startedAt = Date.now();

  var el = document.getElementById("screen-match");
  el.innerHTML =
    '<button type="button" class="back" id="match-back">← Voltar aos cards</button>' +
    '<div class="screen-head"><div class="kicker" style="color:' + p.color + '">Fase ' + p.id + ' · ' + p.level + ' · Pares rápidos</div>' +
    '<h2>Ligue a palavra à tradução</h2>' +
    '<p>Toque numa palavra em inglês (ouça a pronúncia) e depois na tradução certa. Acerto vale +4 XP e sobe a palavra de caixa.</p></div>' +
    '<p class="qsub" id="match-status" style="margin-top:12px">0 de 5 pares · 0 erros</p>' +
    '<div class="pairs"><div class="col" id="pairs-left">' +
      left.map(function(v){ return '<button type="button" class="pair-btn" data-en="' + esc(v[0]) + '">' + esc(v[0]) + '</button>'; }).join("") +
    '</div><div class="col" id="pairs-right">' +
      right.map(function(v){ return '<button type="button" class="pair-btn" data-pt-for="' + esc(v[0]) + '">' + esc(v[2]) + '</button>'; }).join("") +
    '</div></div><div id="match-end"></div>';
  showScreen("screen-match");
  document.getElementById("match-back").addEventListener("click", function(){ renderStudy(); showScreen("screen-study"); });

  function status(){
    document.getElementById("match-status").textContent = matched + " de 5 pares · " + errors + (errors === 1 ? " erro" : " erros");
  }
  function tryPair(){
    if(!selLeft || !selRight) return;
    var en = selLeft.getAttribute("data-en");
    if(en === selRight.getAttribute("data-pt-for")){
      selLeft.classList.add("done"); selRight.classList.add("done");
      selLeft.classList.remove("sel"); selRight.classList.remove("sel");
      matched++; state.xp += 4; logAnswer("match", true, en, p.id); bumpBox(p.id, en, 1);
      soundOk(); renderStats();
      selLeft = null; selRight = null; status();
      if(matched === 5){
        var secs = Math.round((Date.now() - startedAt) / 1000);
        document.getElementById("match-end").innerHTML =
          '<div class="result" style="margin-top:22px"><div class="big-stars">' + starsHtml(errors === 0 ? 3 : errors <= 2 ? 2 : 1) + '</div>' +
          '<h2>Pares completos em ' + secs + 's!</h2>' +
          '<p>' + (errors === 0 ? "Sem nenhum erro — vocabulário afiado." : errors + (errors === 1 ? " erro" : " erros") + " no caminho; as palavras certas subiram de caixa na revisão.") + '</p>' +
          '<div class="cta-row"><button type="button" class="btn" id="match-again">↺ Jogar de novo</button>' +
          '<button type="button" class="btn ghost" id="match-study">Voltar aos cards</button></div></div>';
        beep([660, 880, 1100]);
        document.getElementById("match-again").addEventListener("click", startMatch);
        document.getElementById("match-study").addEventListener("click", function(){ renderStudy(); showScreen("screen-study"); });
        document.getElementById("match-end").scrollIntoView({behavior:"smooth", block:"nearest"});
      }
    }else{
      errors++; logAnswer("match", false, en, p.id);
      var correctPair = p.vocab.filter(function(v){ return v[0] === en; })[0];
      if(correctPair) recordError({ type:"phrase", phaseId:p.id, vocabEn:en, en:en, pt:correctPair[2],
        why:"Pares rápidos: " + en + " — " + correctPair[2] });
      soundNo();
      var l = selLeft, r = selRight;
      l.classList.add("miss"); r.classList.add("miss");
      bumpBox(p.id, en, -1);
      setTimeout(function(){
        l.classList.remove("miss","sel"); r.classList.remove("miss","sel");
      }, 650);
      selLeft = null; selRight = null; status();
    }
  }
  el.querySelectorAll("[data-en]").forEach(function(btn){
    btn.addEventListener("click", function(){
      if(btn.classList.contains("done")) return;
      el.querySelectorAll("[data-en]").forEach(function(b){ b.classList.remove("sel"); });
      selLeft = btn; btn.classList.add("sel");
      speak(btn.getAttribute("data-en"));
      tryPair();
    });
  });
  el.querySelectorAll("[data-pt-for]").forEach(function(btn){
    btn.addEventListener("click", function(){
      if(btn.classList.contains("done")) return;
      el.querySelectorAll("[data-pt-for]").forEach(function(b){ b.classList.remove("sel"); });
      selRight = btn; btn.classList.add("sel");
      tryPair();
    });
  });
}

/* =====================================================================
   FRASES, ESCUTA COM VELOCIDADE E REVISÃO DO DIA (10 MIN)
   Pools unificados de vocabulário (fases liberadas) + frases prontas.
   ===================================================================== */
function shuffleRandom(arr){
  var a = arr.slice();
  for(var i=a.length-1;i>0;i--){
    var j = Math.floor(Math.random() * (i+1));
    var t = a[i]; a[i] = a[j]; a[j] = t;
  }
  return a;
}
function seedFromString(s){
  var h = 7;
  for(var i=0;i<s.length;i++) h = (h * 31 + s.charCodeAt(i)) % 233280;
  return h;
}
function vocabPool(){
  var pool = [];
  PHASES.forEach(function(p){
    if(p.id > state.unlocked) return;
    p.vocab.forEach(function(v){
      var m = getMastery(p.id, v[0]);
      pool.push({ en:v[0], phon:v[1], pt:v[2], phaseId:p.id, vocabEn:v[0], v:v,
                  box:m.box, nextReview:m.nextReview, attempts:m.attempts,
                  due:m.attempts > 0 && m.nextReview <= todayKey() });
    });
  });
  return pool;
}
function phrasePool(){
  return PHRASES.map(function(f){
    return { en:f[1], phon:f[2], pt:f[3], cat:f[0], use:f[4], phaseId:5, vocabEn:null };
  });
}
function combinedPool(){
  var seen = {}, pool = [];
  vocabPool().concat(phrasePool()).forEach(function(item){
    var key = item.en.toLowerCase();
    if(seen[key]) return; /* frase que também está na Fase 5 entra uma vez só */
    seen[key] = true;
    pool.push(item);
  });
  return pool;
}
function makeOptions(pool, item){
  var wrong = shuffleRandom(pool.filter(function(x){
    return x.en !== item.en && x.pt !== item.pt;
  })).slice(0, 3).map(function(x){ return x.pt; });
  var pos = Math.floor(Math.random() * 4);
  var options = wrong.slice();
  options.splice(pos, 0, item.pt);
  return { options:options, answer:pos };
}
function xpForSpeed(rate){
  return rate <= 0.75 ? 5 : rate <= 1 ? 8 : rate <= 1.25 ? 12 : 15;
}
function rateLabel(rate){
  return rate <= 0.75 ? "🐢 Pausado" : rate + "x";
}
/* Linha de áudio padrão: pausado, normal, rápido e falar */
function listenRowHtml(en, phaseId){
  return '<div class="listen-row">' +
    '<button type="button" class="listen slow" data-say="' + esc(en) + '" data-rate="0.75">' + SPK + ' 🐢 Pausado</button>' +
    '<button type="button" class="listen" data-say="' + esc(en) + '" data-rate="1">' + SPK + ' Ouvir 1.0x</button>' +
    '<button type="button" class="listen" data-say="' + esc(en) + '" data-rate="1.25">' + SPK + ' Rápido 1.25x</button>' +
    '<button type="button" class="listen mic" data-speak-check="' + esc(en) + '" data-phase="' + phaseId + '" title="Fale a frase e o app confere sua pronúncia">🎤 Falar</button>' +
  '</div>';
}

/* ---------- Tela: frases de daily & entrevista ---------- */
var phraseFilter = "todas";
function renderPhrases(keepScroll){
  var dailyCount = PHRASES.filter(function(f){ return f[0] === "daily"; }).length;
  var interviewCount = PHRASES.length - dailyCount;
  var filters = [
    ["todas", "Todas (" + PHRASES.length + ")"],
    ["daily", "💬 Daily / reunião (" + dailyCount + ")"],
    ["entrevista", "🎤 Entrevista (" + interviewCount + ")"]
  ];
  var cards = PHRASES.filter(function(f){
    return phraseFilter === "todas" || f[0] === phraseFilter;
  }).map(function(f){
    return '<article class="vcard">' +
      '<span><span class="cat-chip' + (f[0] === "entrevista" ? " interview" : "") + '">' +
        (f[0] === "entrevista" ? "🎤 Entrevista" : "💬 Daily") + '</span></span>' +
      '<div class="word-row"><div>' +
        '<button type="button" class="word" data-say="' + esc(f[1]) + '" data-rate="0.75" title="Toque para ouvir pausado">' + esc(f[1]) + '</button>' +
        '<div class="pt">' + esc(f[3]) + '</div>' +
        '<div class="phon">/' + esc(f[2]) + '/</div>' +
      '</div></div>' +
      listenRowHtml(f[1], 5) +
      '<p class="use-tip"><b>Quando usar:</b> ' + esc(f[4]) + '</p>' +
    '</article>';
  }).join("");

  document.getElementById("screen-phrases").innerHTML =
    '<button type="button" class="back" id="phrases-back">← Voltar ao mapa</button>' +
    '<div class="screen-head"><div class="kicker" style="color:#ff6b9d">Daily &amp; entrevista</div>' +
    '<h2>Frases prontas para falar</h2>' +
    '<p>Toque na frase para ouvir <strong>pausado, trecho por trecho</strong> — a tradução fica sempre logo abaixo. Repita em voz alta depois de cada áudio e use o botão Falar para conferir a pronúncia.</p></div>' +
    '<div class="filter-row" role="group" aria-label="Filtrar frases">' +
      filters.map(function(f){
        return '<button type="button" class="filter-btn' + (phraseFilter === f[0] ? " on" : "") +
          '" data-filter="' + f[0] + '" aria-pressed="' + (phraseFilter === f[0]) + '">' + f[1] + '</button>';
      }).join("") +
    '</div>' +
    '<div class="cards">' + cards + '</div>' +
    '<div class="cta-row"><button type="button" class="btn" id="phrases-daily">⏱️ Fazer a revisão do dia (10 min)</button>' +
    '<button type="button" class="btn ghost" id="phrases-listen">🎧 Treinar escuta com velocidade</button></div>';

  document.getElementById("phrases-back").addEventListener("click", goMap);
  document.getElementById("phrases-daily").addEventListener("click", startDaily);
  document.getElementById("phrases-listen").addEventListener("click", startListen);
  document.querySelectorAll("[data-filter]").forEach(function(btn){
    btn.addEventListener("click", function(){
      phraseFilter = btn.getAttribute("data-filter");
      renderPhrases(true);
    });
  });
  if(keepScroll){
    document.querySelectorAll(".screen").forEach(function(x){ x.classList.remove("active"); });
    document.getElementById("screen-phrases").classList.add("active");
  }else{
    showScreen("screen-phrases");
  }
}

/* ---------- Tela: escuta com velocidade (adaptativa) ---------- */
var LISTEN_RATES = [0.75, 1, 1.25, 1.5];
var listenSession = null;

function startListen(){
  var pool = combinedPool();
  var vocab = shuffleRandom(vocabPool());
  var phrases = shuffleRandom(phrasePool());
  var picked = shuffleRandom(vocab.slice(0, 5).concat(phrases.slice(0, 5)));
  listenSession = {
    items: picked.map(function(item){
      var o = makeOptions(pool, item);
      return { en:item.en, pt:item.pt, phon:item.phon, phaseId:item.phaseId,
               vocabEn:item.vocabEn, options:o.options, answer:o.answer };
    }),
    idx:0, correct:0, xp:0, run:0, rateIdx:1, answered:false
  };
  showScreen("screen-listen");
  renderListenItem(true);
}
function renderListenItem(autoplay){
  var s = listenSession;
  if(s.idx >= s.items.length){ renderListenSummary(); return; }
  s.answered = false;
  var item = s.items[s.idx];
  var rate = LISTEN_RATES[s.rateIdx];
  var pct = Math.round((s.idx / s.items.length) * 100);
  document.getElementById("screen-listen").innerHTML =
    '<button type="button" class="back" id="listen-back">← Voltar ao mapa</button>' +
    '<div class="screen-head"><div class="kicker" style="color:var(--blue)">🎧 Escuta com velocidade</div>' +
    '<h2>Ouça sem ver o texto</h2>' +
    '<p>Rodada ' + (s.idx+1) + ' de ' + s.items.length + ' · acertos: ' + s.correct +
      ' · velocidade atual: <strong>' + rateLabel(rate) + '</strong> (vale ' + xpForSpeed(rate) + ' XP)' +
      (state.listenBestSpeed > 0 ? ' · seu recorde: ' + rateLabel(state.listenBestSpeed) : '') + '</p></div>' +
    '<div class="progress" style="margin-top:14px"><i style="width:' + pct + '%"></i></div>' +
    '<div class="rate-row" role="group" aria-label="Velocidade da escuta">' +
      LISTEN_RATES.map(function(r, i){
        return '<button type="button" class="rate-btn' + (i === s.rateIdx ? " on" : "") +
          '" data-rate-idx="' + i + '" aria-pressed="' + (i === s.rateIdx) + '">' + rateLabel(r) + '</button>';
      }).join("") +
    '</div>' +
    '<button type="button" class="big-listen" data-say="' + esc(item.en) + '" data-rate="' + rate + '">' +
      '<span class="spk" aria-hidden="true">' + SPK + '</span>' +
      '<span><b>Toque para ouvir em ' + rateLabel(rate) + '</b>' +
      '<span>Pode repetir quantas vezes quiser · acertou 2 seguidas, acelera</span></span></button>' +
    '<div class="options">' + item.options.map(function(opt, i){
        return '<button type="button" class="opt" data-listen-opt="' + i + '">' +
          '<span class="letter">' + "ABCD"[i] + '</span><span>' + esc(opt) + '</span></button>';
      }).join("") + '</div>' +
    '<div class="feedback" id="listen-feedback" aria-live="polite"></div>';

  document.getElementById("listen-back").addEventListener("click", goMap);
  document.querySelectorAll("[data-rate-idx]").forEach(function(btn){
    btn.addEventListener("click", function(){
      if(s.answered) return;
      s.rateIdx = Number(btn.getAttribute("data-rate-idx"));
      renderListenItem(true);
    });
  });
  document.querySelectorAll("[data-listen-opt]").forEach(function(btn){
    btn.addEventListener("click", function(){
      if(s.answered) return;
      s.answered = true;
      var chosen = Number(btn.getAttribute("data-listen-opt"));
      var ok = chosen === item.answer;
      var rateNow = LISTEN_RATES[s.rateIdx];
      document.querySelectorAll("[data-listen-opt]").forEach(function(b){
        b.disabled = true;
        var i = Number(b.getAttribute("data-listen-opt"));
        if(i === item.answer) b.classList.add("correct");
        else if(i === chosen) b.classList.add("wrong");
      });
      state.totalAnswered++;
      logAnswer("listening", ok, item.en, item.phaseId);
      if(!ok) recordError({ type:"listening", phaseId:item.phaseId, vocabEn:item.vocabEn || null,
        q:"Ouça e escolha a tradução", options:item.options, answer:item.answer,
        why:item.en + " — " + item.pt, say:item.en });
      var gained = 0, speedMsg = "";
      if(ok){
        state.totalCorrect++;
        s.correct++;
        s.run++;
        gained = xpForSpeed(rateNow);
        s.xp += gained;
        state.xp += gained;
        if(rateNow > state.listenBestSpeed) state.listenBestSpeed = rateNow;
        if(item.vocabEn) bumpBox(item.phaseId, item.vocabEn, 1);
        soundOk();
        if(s.run >= 2 && s.rateIdx < LISTEN_RATES.length - 1){
          s.rateIdx++;
          s.run = 0;
          speedMsg = " 🚀 Velocidade subiu para " + rateLabel(LISTEN_RATES[s.rateIdx]) + " na próxima!";
        }
      }else{
        s.run = 0;
        if(item.vocabEn) bumpBox(item.phaseId, item.vocabEn, -5);
        soundNo();
        if(s.rateIdx > 0){
          s.rateIdx--;
          speedMsg = " 🐢 A próxima vai mais devagar: " + rateLabel(LISTEN_RATES[s.rateIdx]) + ".";
        }
      }
      renderStats();
      speak(item.en, 0.75); /* repete pausado para fixar */
      var last = s.idx === s.items.length - 1;
      var fb = document.getElementById("listen-feedback");
      fb.className = "feedback show " + (ok ? "ok" : "no");
      fb.innerHTML =
        '<h3>' + (ok ? "✓ Correto em " + rateLabel(rateNow) + "! +" + gained + " XP" : "✗ Não foi dessa vez") + '</h3>' +
        '<p><strong>' + esc(item.en) + '</strong> <span style="color:var(--yellow)">/' + esc(item.phon) + '/</span>' +
          translationLine(item.pt) + esc(speedMsg) + '</p>' +
        '<button type="button" class="btn" id="listen-next">' + (last ? "Ver resultado" : "Próxima rodada →") + '</button>';
      document.getElementById("listen-next").addEventListener("click", function(){
        s.idx++;
        renderListenItem(true);
        window.scrollTo(0,0);
      });
      fb.scrollIntoView({behavior:"smooth", block:"nearest"});
    });
  });
  if(autoplay) speak(item.en, rate);
}
function renderListenSummary(){
  var s = listenSession;
  var msg = s.correct >= 8
    ? "Escuta afiada! Você já acompanha frase de daily e entrevista sem precisar ler."
    : s.correct >= 5
      ? "Bom caminho: repita no modo pausado as que errou e tente acelerar de novo."
      : "Comece pelo modo pausado, repita cada frase em voz alta e suba a velocidade aos poucos.";
  document.getElementById("screen-listen").innerHTML =
    '<button type="button" class="back" id="listen-back">← Voltar ao mapa</button>' +
    '<div class="result"><div class="big-stars">' + (s.correct >= 8 ? "★★★" : s.correct >= 5 ? "★★" : "★") + '</div>' +
    '<h2>Escuta concluída: ' + s.correct + ' de ' + s.items.length + '</h2>' +
    '<p>' + esc(msg) + '</p>' +
    '<div class="result-stats">' +
      '<div class="rstat"><b>+' + s.xp + ' XP</b><span>NESTE TREINO</span></div>' +
      '<div class="rstat"><b>' + (state.listenBestSpeed > 0 ? rateLabel(state.listenBestSpeed) : "—") + '</b><span>RECORDE DE VELOCIDADE</span></div>' +
      '<div class="rstat"><b>' + state.xp + ' XP</b><span>TOTAL · NÍVEL ' + levelInfo(state.xp).n + '</span></div>' +
    '</div>' +
    '<div class="cta-row"><button type="button" class="btn" id="listen-again">↺ Treinar de novo</button>' +
    '<button type="button" class="btn ghost" id="listen-daily">⏱️ Revisão do dia (10 min)</button></div>' +
    '<div class="cta-row"><button type="button" class="btn ghost" id="listen-map">Voltar ao mapa</button></div></div>';
  beep([660, 880, 1100]);
  document.getElementById("listen-back").addEventListener("click", goMap);
  document.getElementById("listen-map").addEventListener("click", goMap);
  document.getElementById("listen-again").addEventListener("click", startListen);
  document.getElementById("listen-daily").addEventListener("click", startDaily);
}

/* ---------- Tela: revisão do dia — sessão guiada de 10 minutos ---------- */
var dailySession = null;

function buildDailyItems(){
  var seed = seedFromString(todayKey());
  var pool = combinedPool();
  /* 8 palavras: vencidas hoje primeiro, depois caixa menor, girando a cada dia */
  var vocab = shuffleSeeded(vocabPool(), seed);
  vocab.sort(function(a, b){
    if(a.due !== b.due) return a.due ? -1 : 1;
    if(a.box !== b.box) return a.box - b.box;
    return String(a.nextReview) < String(b.nextReview) ? -1 : 1;
  });
  var flash = vocab.slice(0, 8).map(function(item){
    return { kind:"flash", en:item.en, pt:item.pt, phon:item.phon, phaseId:item.phaseId, v:item.v };
  });
  var flashEns = {};
  flash.forEach(function(f){ flashEns[f.en] = true; });
  /* 6 escutas: 3 palavras + 3 frases, velocidade subindo do pausado ao 1.5x */
  var listenVocab = shuffleSeeded(vocabPool().filter(function(x){ return !flashEns[x.en]; }), seed + 11).slice(0, 3);
  var listenPhrases = shuffleSeeded(phrasePool(), seed + 23).slice(0, 3);
  var rates = [0.75, 0.75, 1, 1, 1.25, 1.5];
  var listen = shuffleSeeded(listenVocab.concat(listenPhrases), seed + 37).map(function(item, i){
    var o = makeOptions(pool, item);
    return { kind:"dlisten", en:item.en, pt:item.pt, phon:item.phon, phaseId:item.phaseId,
             vocabEn:item.vocabEn, rate:rates[i], options:o.options, answer:o.answer };
  });
  /* 6 frases para repetir em voz alta: 3 de daily + 3 de entrevista */
  var phrases = shuffleSeeded(phrasePool().filter(function(x){ return x.cat === "daily"; }), seed + 41).slice(0, 3)
    .concat(shuffleSeeded(phrasePool().filter(function(x){ return x.cat === "entrevista"; }), seed + 53).slice(0, 3));
  phrases = shuffleSeeded(phrases, seed + 67).map(function(item){
    return { kind:"phrase", en:item.en, pt:item.pt, phon:item.phon, cat:item.cat, use:item.use };
  });
  /* Intercala os três tipos: palavra, escuta, frase, palavra... */
  var items = [], queues = [flash, listen, phrases], added = true;
  while(added){
    added = false;
    queues.forEach(function(q){
      if(q.length){ items.push(q.shift()); added = true; }
    });
  }
  return items;
}
function startDaily(){
  stopDailyTimer();
  dailySession = null;
  var done = state.dailyDoneDate === todayKey();
  document.getElementById("screen-daily").innerHTML =
    '<button type="button" class="back" id="daily-back">← Voltar ao mapa</button>' +
    '<div class="screen-head"><div class="kicker" style="color:var(--green)">⏱️ Revisão do dia</div>' +
    '<h2>10 minutos, todo dia</h2>' +
    '<p>' + (done
      ? "Você já fez a revisão de hoje ✓ — pode refazer para fixar ainda mais (o conjunto de hoje é o mesmo)."
      : "Sessão guiada com timer: 20 itens em cerca de 30 segundos cada. O áudio fala pausado, trecho por trecho, para você repetir junto.") +
    (state.dayStreak > 0 ? ' Sequência atual: 🔥 ' + state.dayStreak + (state.dayStreak === 1 ? " dia." : " dias.") : "") +
    '</p></div>' +
    '<div class="plan-list">' +
      '<div class="plan-item"><span class="a-ic">🧠</span><span><b>8 palavras fracas</b><span>As que estão nas caixas mais baixas da repetição espaçada.</span></span></div>' +
      '<div class="plan-item"><span class="a-ic">🎧</span><span><b>6 escutas com velocidade</b><span>Começa no pausado e sobe até 1.5x, sem ver o texto.</span></span></div>' +
      '<div class="plan-item"><span class="a-ic">💬</span><span><b>6 frases de daily &amp; entrevista</b><span>Ouça pausado, repita em voz alta e confira com o botão Falar.</span></span></div>' +
    '</div>' +
    '<div class="cta-row"><button type="button" class="btn" id="daily-start">▶ ' +
      (done ? "Refazer a revisão de hoje" : "Começar os 10 minutos") + '</button></div>' +
    '<p class="qsub">Dá para pausar o timer quando precisar. Se sair no meio, o XP já ganho fica salvo, mas o dia só marca como feito ao concluir.</p>';
  document.getElementById("daily-back").addEventListener("click", goMap);
  document.getElementById("daily-start").addEventListener("click", beginDaily);
  showScreen("screen-daily");
}
function beginDaily(){
  dailySession = {
    items: buildDailyItems(), idx:0, correct:0, xp:0,
    secondsLeft: 600, paused:false, finished:false, timer:null, answered:false
  };
  dailySession.timer = setInterval(tickDaily, 1000);
  renderDailyItem();
}
function stopDailyTimer(){
  if(dailySession && dailySession.timer){
    clearInterval(dailySession.timer);
    dailySession.timer = null;
  }
}
function formatClock(secs){
  var m = Math.floor(secs / 60), s = secs % 60;
  return (m < 10 ? "0" : "") + m + ":" + (s < 10 ? "0" : "") + s;
}
function tickDaily(){
  var s = dailySession;
  if(!s || s.paused || s.finished) return;
  s.secondsLeft--;
  var pill = document.getElementById("daily-timer");
  if(pill){
    pill.textContent = "⏱️ " + formatClock(Math.max(0, s.secondsLeft));
    pill.classList.toggle("low", s.secondsLeft <= 60);
  }
  if(s.secondsLeft <= 0) finishDaily(true);
}
function pauseDaily(auto){
  var s = dailySession;
  if(!s || s.finished || s.paused) return;
  s.paused = true;
  var btn = document.getElementById("daily-pause");
  if(btn) btn.textContent = "▶ Continuar";
  var body = document.getElementById("daily-body");
  if(body) body.classList.add("paused-body");
  if(auto) toast("Revisão pausada enquanto você estava fora do app. Toque em Continuar.");
}
function advanceDaily(){
  dailySession.idx++;
  renderDailyItem();
  window.scrollTo(0,0);
}
function renderDailyItem(){
  var s = dailySession;
  if(!s) return;
  if(s.idx >= s.items.length){ finishDaily(false); return; }
  s.answered = false;
  var item = s.items[s.idx];
  var pct = Math.round((s.idx / s.items.length) * 100);
  var labels = { flash:"🧠 Palavra fraca", dlisten:"🎧 Escuta com velocidade", phrase:"💬 Frase para repetir" };
  var body = "";

  if(item.kind === "flash"){
    body = '<div class="flash">' +
      '<button type="button" class="fword" data-say="' + esc(item.en) + '" data-rate="0.75" title="Toque para ouvir pausado">' + esc(item.en) + '</button>' +
      '<div class="fphon">/' + esc(item.phon) + '/</div>' +
      '<div style="margin-top:14px;display:flex;justify-content:center">' + listenRowHtml(item.en, item.phaseId) + '</div>' +
      '<div id="daily-reveal"></div>' +
      '<div class="grade-row" id="daily-grade">' +
        '<button type="button" class="btn blue" id="daily-show">Mostrar a tradução</button></div>' +
    '</div>';
  }else if(item.kind === "dlisten"){
    body = '<h2 class="qtitle">Ouça em ' + rateLabel(item.rate) + ' e escolha a tradução</h2>' +
      '<button type="button" class="big-listen" data-say="' + esc(item.en) + '" data-rate="' + item.rate + '">' +
        '<span class="spk" aria-hidden="true">' + SPK + '</span>' +
        '<span><b>Toque para ouvir em ' + rateLabel(item.rate) + '</b>' +
        '<span>Vale ' + xpForSpeed(item.rate) + ' XP · sem ver o texto</span></span></button>' +
      '<div class="listen-row" style="margin-top:12px">' +
        '<button type="button" class="listen slow" data-say="' + esc(item.en) + '" data-rate="0.75">' + SPK + ' Ouvir pausado, trecho por trecho</button></div>' +
      '<div class="options">' + item.options.map(function(opt, i){
          return '<button type="button" class="opt" data-daily-opt="' + i + '">' +
            '<span class="letter">' + "ABCD"[i] + '</span><span>' + esc(opt) + '</span></button>';
        }).join("") + '</div>' +
      '<div class="feedback" id="daily-feedback" aria-live="polite"></div>';
  }else{ /* phrase */
    body = '<div class="flash">' +
      '<span class="cat-chip' + (item.cat === "entrevista" ? " interview" : "") + '">' +
        (item.cat === "entrevista" ? "🎤 Entrevista" : "💬 Daily") + '</span>' +
      '<div style="margin-top:14px"><button type="button" class="fword" data-say="' + esc(item.en) + '" data-rate="0.75" title="Toque para ouvir pausado">' + esc(item.en) + '</button></div>' +
      '<div class="pt" style="font-size:1.1rem;font-weight:900;color:#7be8ae;margin-top:8px">' + esc(item.pt) + '</div>' +
      '<div class="fphon">/' + esc(item.phon) + '/</div>' +
      '<div style="margin-top:14px;display:flex;justify-content:center">' + listenRowHtml(item.en, 5) + '</div>' +
      '<p class="use-tip" style="margin-top:14px"><b>Quando usar:</b> ' + esc(item.use) + '</p>' +
      '<p class="qsub">Ouça pausado e repita em voz alta 2 vezes, no mesmo ritmo.</p>' +
      '<div class="grade-row">' +
        '<button type="button" class="btn ghost" id="daily-skip">Pular</button>' +
        '<button type="button" class="btn" id="daily-repeated">✓ Repeti em voz alta (+5 XP)</button>' +
      '</div></div>';
  }

  document.getElementById("screen-daily").innerHTML =
    '<div class="session-head">' +
      '<button type="button" class="quit" id="daily-quit" aria-label="Sair da revisão do dia">✕</button>' +
      '<span class="timer-pill' + (s.secondsLeft <= 60 ? " low" : "") + '" id="daily-timer">⏱️ ' + formatClock(s.secondsLeft) + '</span>' +
      '<button type="button" class="listen" id="daily-pause">' + (s.paused ? "▶ Continuar" : "⏸ Pausar") + '</button>' +
      '<span class="chip">Item ' + (s.idx+1) + ' de ' + s.items.length + ' · +' + s.xp + ' XP</span>' +
    '</div>' +
    '<div class="progress" style="margin-top:14px"><i style="width:' + pct + '%"></i></div>' +
    '<div class="qtype">' + labels[item.kind] + '</div>' +
    '<div id="daily-body"' + (s.paused ? ' class="paused-body"' : "") + '>' + body + '</div>';

  document.getElementById("daily-quit").addEventListener("click", function(){
    stopDailyTimer();
    dailySession = null;
    toast("Revisão interrompida. O XP já ganho está salvo; o dia marca como feito ao concluir os 20 itens.");
    goMap();
  });
  document.getElementById("daily-pause").addEventListener("click", function(){
    if(s.paused){
      s.paused = false;
      this.textContent = "⏸ Pausar";
      var b = document.getElementById("daily-body");
      if(b) b.classList.remove("paused-body");
    }else{
      pauseDaily(false);
    }
  });

  if(item.kind === "flash"){
    document.getElementById("daily-show").addEventListener("click", function(){
      document.getElementById("daily-reveal").innerHTML =
        '<div class="fback"><div class="pt">' + esc(item.pt) + '</div>' +
        exampleButton(item.v, "margin-top:14px") +
        codeButton(item.v, "margin-top:10px") + '</div>';
      document.getElementById("daily-grade").innerHTML =
        '<button type="button" class="btn red" id="daily-no">↩ Ainda não sei</button>' +
        '<button type="button" class="btn" id="daily-yes">✓ Eu sei (+5 XP)</button>';
      document.getElementById("daily-yes").addEventListener("click", function(){
        logAnswer("review", true, item.en, item.phaseId);
        bumpBox(item.phaseId, item.en, 1);
        state.totalAnswered++; state.totalCorrect++; s.correct++;
        s.xp += 5; state.xp += 5;
        soundOk(); renderStats(); advanceDaily();
      });
      document.getElementById("daily-no").addEventListener("click", function(){
        logAnswer("review", false, item.en, item.phaseId);
        recordError({ type:"phrase", phaseId:item.phaseId, vocabEn:item.en, en:item.en, pt:item.pt,
          why:"Revisão do dia: " + item.en + " — " + item.pt });
        bumpBox(item.phaseId, item.en, -5);
        state.totalAnswered++;
        soundNo(); renderStats();
        toast("Sem problema: “" + item.en + "” volta nas próximas revisões.");
        advanceDaily();
      });
    });
  }else if(item.kind === "dlisten"){
    document.querySelectorAll("[data-daily-opt]").forEach(function(btn){
      btn.addEventListener("click", function(){
        if(s.answered) return;
        s.answered = true;
        var chosen = Number(btn.getAttribute("data-daily-opt"));
        var ok = chosen === item.answer;
        document.querySelectorAll("[data-daily-opt]").forEach(function(b){
          b.disabled = true;
          var i = Number(b.getAttribute("data-daily-opt"));
          if(i === item.answer) b.classList.add("correct");
          else if(i === chosen) b.classList.add("wrong");
        });
        state.totalAnswered++;
        logAnswer("listening", ok, item.en, item.phaseId);
        if(!ok) recordError({ type:"listening", phaseId:item.phaseId, vocabEn:item.vocabEn || null,
          q:"Ouça e escolha a tradução", options:item.options, answer:item.answer,
          why:item.en + " — " + item.pt, say:item.en });
        var gained = 0;
        if(ok){
          state.totalCorrect++; s.correct++;
          gained = xpForSpeed(item.rate);
          s.xp += gained; state.xp += gained;
          if(item.rate > state.listenBestSpeed) state.listenBestSpeed = item.rate;
          if(item.vocabEn) bumpBox(item.phaseId, item.vocabEn, 1);
          soundOk();
        }else{
          if(item.vocabEn) bumpBox(item.phaseId, item.vocabEn, -5);
          soundNo();
        }
        renderStats();
        speak(item.en, 0.75); /* repete pausado para fixar */
        var fb = document.getElementById("daily-feedback");
        fb.className = "feedback show " + (ok ? "ok" : "no");
        fb.innerHTML =
          '<h3>' + (ok ? "✓ Correto em " + rateLabel(item.rate) + "! +" + gained + " XP" : "✗ Não foi dessa vez") + '</h3>' +
          '<p><strong>' + esc(item.en) + '</strong> <span style="color:var(--yellow)">/' + esc(item.phon) + '/</span>' +
            translationLine(item.pt) + '</p>' +
          '<button type="button" class="btn" id="daily-next">Continuar →</button>';
        document.getElementById("daily-next").addEventListener("click", advanceDaily);
        fb.scrollIntoView({behavior:"smooth", block:"nearest"});
      });
    });
  }else{
    document.getElementById("daily-repeated").addEventListener("click", function(){
      s.xp += 5; state.xp += 5;
      soundOk(); renderStats(); advanceDaily();
    });
    document.getElementById("daily-skip").addEventListener("click", advanceDaily);
  }
}
function finishDaily(timeout){
  var s = dailySession;
  if(!s || s.finished) return;
  s.finished = true;
  stopDailyTimer();
  var doneItems = Math.min(s.idx, s.items.length);
  var alreadyDone = state.dailyDoneDate === todayKey();
  state.dailyDoneDate = todayKey();
  state.dailySessions++;
  renderStats(); /* salva o dia feito e atualiza os selos */
  var usedSecs = 600 - Math.max(0, s.secondsLeft);
  document.getElementById("screen-daily").innerHTML =
    '<button type="button" class="back" id="daily-back">← Voltar ao mapa</button>' +
    '<div class="result"><div class="big-stars">' + (timeout ? "★" : "★★★") + '</div>' +
    '<h2>' + (timeout ? "Tempo de 10 minutos cumprido! ⏱️" : "Revisão do dia concluída! 🎉") + '</h2>' +
    '<p>' + (timeout
      ? "Você estudou os 10 minutos de hoje (" + doneItems + " de " + s.items.length + " itens). Amanhã o conjunto gira e as palavras fracas voltam."
      : "Você terminou os " + s.items.length + " itens em " + formatClock(usedSecs) + ". " +
        (alreadyDone ? "Dia já estava marcado — fixação extra conta em dobro na memória." : "Dia marcado como feito: volte amanhã para manter a sequência.")) +
    '</p>' +
    '<div class="result-stats">' +
      '<div class="rstat"><b>+' + s.xp + ' XP</b><span>NESTA REVISÃO</span></div>' +
      '<div class="rstat"><b>' + s.correct + ' ✓</b><span>ACERTOS (PALAVRA + ESCUTA)</span></div>' +
      '<div class="rstat"><b>' + (state.dayStreak > 0 ? "🔥 " + state.dayStreak : "—") + '</b><span>DIAS SEGUIDOS</span></div>' +
    '</div>' +
    '<div class="cta-row"><button type="button" class="btn" id="daily-listen">🎧 Treinar escuta com velocidade</button>' +
    '<button type="button" class="btn ghost" id="daily-phrases">💬 Ver frases de daily &amp; entrevista</button></div>' +
    '<div class="cta-row"><button type="button" class="btn ghost" id="daily-map">Voltar ao mapa</button></div></div>';
  beep([660, 880, 1100]);
  dailySession = null;
  document.getElementById("daily-back").addEventListener("click", goMap);
  document.getElementById("daily-map").addEventListener("click", goMap);
  document.getElementById("daily-listen").addEventListener("click", startListen);
  document.getElementById("daily-phrases").addEventListener("click", function(){ renderPhrases(); });
  showScreen("screen-daily");
}

/* =====================================================================
   TREINO DE PRONÚNCIA — reconhecimento de voz (Bublo/Lexora)
   ===================================================================== */
function normalizeSpeech(s){
  return s.toLowerCase().replace(/[^a-z0-9 ]/g, " ").replace(/\s+/g, " ").trim();
}
function checkPronunciation(target, phaseId, btn){
  var Rec = window.SpeechRecognition || window.webkitSpeechRecognition;
  if(!Rec){
    toast("Este navegador não reconhece voz. No Chrome (Linux/Android) o botão Falar funciona; ouça e repita em voz alta por enquanto.");
    speak(target, 0.75);
    return;
  }
  var rec = new Rec();
  rec.lang = "en-US";
  rec.interimResults = false;
  rec.maxAlternatives = 3;
  var original = btn.innerHTML;
  btn.classList.add("listening");
  btn.innerHTML = "🎤 Ouvindo… fale agora";
  rec.onresult = function(ev){
    var heard = [];
    for(var i=0;i<ev.results[0].length;i++) heard.push(ev.results[0][i].transcript);
    var want = normalizeSpeech(target);
    var ok = heard.some(function(h){
      var got = normalizeSpeech(h);
      return got === want || got.indexOf(want) !== -1 || want.indexOf(got) !== -1;
    });
    logAnswer("speaking", ok, target, phaseId);
    if(ok){
      var key = masteryKey(phaseId, target);
      if(!state.spoken[key]){ state.spoken[key] = true; state.xp += 5; bumpBox(phaseId, target, 1); }
      soundOk(); renderStats();
      toast("🎉 Pronúncia reconhecida: “" + heard[0] + "” (+5 XP)");
    }else{
      soundNo();
      renderStats();
      toast("Ouvi “" + heard[0] + "”. O alvo é “" + target + "” — ouça no modo pausado e tente de novo.");
      speak(target, 0.75);
    }
  };
  rec.onerror = function(ev){
    if(ev.error === "not-allowed" || ev.error === "service-not-allowed")
      toast("Microfone bloqueado. Libere o microfone para este site nas configurações do navegador.");
    else if(ev.error === "no-speech")
      toast("Não ouvi nada. Toque em Falar e diga a palavra logo em seguida.");
    else
      toast("Não consegui ouvir agora (" + ev.error + "). Tente de novo.");
  };
  rec.onend = function(){ btn.classList.remove("listening"); btn.innerHTML = original; };
  try{ rec.start(); }catch(e){ btn.classList.remove("listening"); btn.innerHTML = original; }
}


/* =====================================================================
   CADERNO DE ERROS — refazer só o que foi errado
   ===================================================================== */
var errorSession = null;
function startErrors(){
  var el = document.getElementById("screen-errors");
  if(state.errorNotebook.length === 0){
    el.innerHTML =
      '<button type="button" class="back" id="err-back">← Voltar ao mapa</button>' +
      '<div class="result"><div class="big-stars">★★★</div>' +
      '<h2>Caderno vazio 🎉</h2>' +
      '<p>Nenhum erro guardado. Quando você errar num desafio, escuta, revisão ou pares, o item entra aqui para você refazer até acertar.</p>' +
      '<div class="cta-row"><button type="button" class="btn" id="err-map">Voltar ao mapa</button></div></div>';
    showScreen("screen-errors");
    document.getElementById("err-back").addEventListener("click", goMap);
    document.getElementById("err-map").addEventListener("click", goMap);
    return;
  }
  var queue = state.errorNotebook.slice().sort(function(a, b){
    return (b.count || 1) - (a.count || 1);
  });
  errorSession = { queue:queue, idx:0, resolved:0, xp:0, answered:false };
  showScreen("screen-errors");
  renderErrorItem(false);
}
function renderErrorItem(revealed){
  var s = errorSession, el = document.getElementById("screen-errors");
  if(!s || s.idx >= s.queue.length){
    var left = state.errorNotebook.length;
    el.innerHTML =
      '<button type="button" class="back" id="err-back">← Voltar ao mapa</button>' +
      '<div class="result"><div class="big-stars">' + (left === 0 ? "★★★" : "★★") + '</div>' +
      '<h2>' + (left === 0 ? "Caderno limpo! 🎉" : "Rodada do caderno concluída") + '</h2>' +
      '<p>Você resolveu ' + s.resolved + ' de ' + s.queue.length + ' itens' +
        (left ? ". Restam " + left + " no caderno — eles voltam na próxima rodada." : ". Nenhum erro pendente.") + '</p>' +
      '<div class="result-stats"><div class="rstat"><b>+' + s.xp + ' XP</b><span>NESTA RODADA</span></div>' +
      '<div class="rstat"><b>' + left + '</b><span>ERROS RESTANTES</span></div></div>' +
      '<div class="cta-row">' +
        (left ? '<button type="button" class="btn" id="err-again">↺ Refazer os restantes</button>' : "") +
        '<button type="button" class="btn ghost" id="err-map">Voltar ao mapa</button></div></div>';
    document.getElementById("err-back").addEventListener("click", goMap);
    document.getElementById("err-map").addEventListener("click", goMap);
    var again = document.getElementById("err-again");
    if(again) again.addEventListener("click", startErrors);
    return;
  }
  s.answered = false;
  var item = s.queue[s.idx];
  var pct = Math.round((s.idx / s.queue.length) * 100);
  var head =
    '<button type="button" class="back" id="err-back">← Voltar ao mapa</button>' +
    '<div class="screen-head"><div class="kicker" style="color:var(--red)">📕 Caderno de erros</div>' +
    '<h2>Refaça o que você errou</h2>' +
    '<p>Item ' + (s.idx+1) + ' de ' + s.queue.length +
      (item.phaseId ? ' · Fase ' + item.phaseId : '') +
      ((item.count || 1) > 1 ? ' · errado ' + item.count + ' vezes' : '') +
      ' · acertou, sai do caderno (+8 XP)</p></div>' +
    '<div class="progress" style="margin-top:14px"><i style="width:' + pct + '%"></i></div>';
  var body = "";
  if(item.options && item.options.length){
    body = '<h2 class="qtitle" style="margin-top:20px">' + esc(item.q || "Escolha a alternativa certa") + '</h2>' +
      (item.say
        ? '<button type="button" class="big-listen" data-say="' + esc(item.say) + '" data-rate="0.75">' +
            '<span class="spk" aria-hidden="true">' + SPK + '</span>' +
            '<span><b>Toque para ouvir pausado</b><span>Repita em voz alta antes de responder</span></span></button>'
        : "") +
      (item.code
        ? '<div class="codeblock qcode' + (String(item.code).indexOf("Traceback") !== -1 ? " traceback" : "") + '">' + esc(item.code) + '</div>'
        : "") +
      '<div class="options">' + item.options.map(function(opt, i){
          return '<button type="button" class="opt" data-err-opt="' + i + '">' +
            '<span class="letter">' + "ABCD"[i] + '</span><span' + (item.monoOptions ? ' class="mono-opt"' : '') + '>' + esc(opt) + '</span></button>';
        }).join("") + '</div>' +
      '<div class="feedback" id="err-feedback" aria-live="polite"></div>';
  }else{
    body = '<div class="flash">' +
      '<button type="button" class="fword" data-say="' + esc(item.en || "") + '" data-rate="0.75" title="Toque para ouvir pausado">' + esc(item.en || "") + '</button>' +
      '<div style="margin-top:14px;display:flex;justify-content:center">' + listenRowHtml(item.en || "", item.phaseId || 5) + '</div>' +
      (revealed
        ? '<div class="fback"><div class="pt">' + esc(item.pt || "") + '</div>' +
            (item.why ? '<p class="use-tip" style="margin-top:10px">' + esc(item.why) + '</p>' : "") + '</div>' +
          '<div class="grade-row">' +
            '<button type="button" class="btn red" id="err-no">↩ Ainda não sei</button>' +
            '<button type="button" class="btn" id="err-yes">✓ Agora eu sei (+8 XP)</button></div>'
        : '<div class="grade-row"><button type="button" class="btn blue" id="err-show">Mostrar a tradução</button></div>') +
      '</div>';
  }
  el.innerHTML = head + body;
  document.getElementById("err-back").addEventListener("click", goMap);

  function settle(ok){
    var skill = item.type === "listening" ? "listening"
      : (item.type === "detective" || item.type === "traceback") ? "detective"
      : item.options ? "translation" : "review";
    logAnswer(skill, ok, item.vocabEn || item.en || item.q || item.type, item.phaseId || "");
    state.totalAnswered++;
    if(ok){
      state.totalCorrect++;
      resolveError(item.key);
      s.resolved++;
      s.xp += 8;
      state.xp += 8;
      if(item.vocabEn && item.phaseId) bumpBox(item.phaseId, item.vocabEn, 1);
      soundOk();
    }else{
      recordError(item); /* continua no caderno, contador sobe */
      soundNo();
    }
    renderStats();
  }
  if(item.options && item.options.length){
    el.querySelectorAll("[data-err-opt]").forEach(function(btn){
      btn.addEventListener("click", function(){
        if(s.answered) return;
        s.answered = true;
        var chosen = Number(btn.getAttribute("data-err-opt"));
        var ok = chosen === item.answer;
        el.querySelectorAll("[data-err-opt]").forEach(function(b){
          b.disabled = true;
          var i = Number(b.getAttribute("data-err-opt"));
          if(i === item.answer) b.classList.add("correct");
          else if(i === chosen) b.classList.add("wrong");
        });
        settle(ok);
        if(item.say) speak(item.say, 0.75);
        var fb = document.getElementById("err-feedback");
        fb.className = "feedback show " + (ok ? "ok" : "no");
        fb.innerHTML =
          '<h3>' + (ok ? "✓ Resolvido! Saiu do caderno (+8 XP)" : "✗ Continua no caderno") + '</h3>' +
          '<p>' + esc(item.why || "") + '</p>' +
          '<button type="button" class="btn" id="err-next">Continuar →</button>';
        document.getElementById("err-next").addEventListener("click", function(){
          s.idx++; renderErrorItem(false); window.scrollTo(0,0);
        });
        fb.scrollIntoView({behavior:"smooth", block:"nearest"});
      });
    });
  }else if(!revealed){
    document.getElementById("err-show").addEventListener("click", function(){ renderErrorItem(true); });
  }else{
    document.getElementById("err-yes").addEventListener("click", function(){
      settle(true); s.idx++; renderErrorItem(false); window.scrollTo(0,0);
    });
    document.getElementById("err-no").addEventListener("click", function(){
      settle(false);
      toast("Sem problema: fica no caderno e vence hoje na revisão também.");
      s.idx++; renderErrorItem(false); window.scrollTo(0,0);
    });
  }
}

/* =====================================================================
   ERRO REAL — ler o traceback completo e apontar a causa
   ===================================================================== */
var tracebackSession = null;
function startTraceback(){
  tracebackSession = {
    items: shuffleRandom(TRACEBACKS).map(function(t){
      var copy = { title:t.title, code:t.code, keyLinePt:t.keyLinePt,
                   options:t.options.slice(), answer:t.answer, why:t.why };
      return shuffleOptions(copy, seedFromString(t.title) + Math.floor(Math.random() * 997));
    }),
    idx:0, correct:0, xp:0, answered:false
  };
  showScreen("screen-traceback");
  renderTracebackItem();
}
function renderTracebackItem(){
  var s = tracebackSession, el = document.getElementById("screen-traceback");
  if(s.idx >= s.items.length){
    el.innerHTML =
      '<button type="button" class="back" id="tb-back">← Voltar ao mapa</button>' +
      '<div class="result"><div class="big-stars">' + (s.correct >= 5 ? "★★★" : s.correct >= 3 ? "★★" : "★") + '</div>' +
      '<h2>Tracebacks lidos: ' + s.correct + ' de ' + s.items.length + '</h2>' +
      '<p>Regra de ouro: leia a última linha primeiro — ela diz o tipo do erro e a causa. O que você errou foi para o caderno de erros.</p>' +
      '<div class="result-stats"><div class="rstat"><b>+' + s.xp + ' XP</b><span>NESTE MODO</span></div>' +
      '<div class="rstat"><b>' + state.errorNotebook.length + '</b><span>NO CADERNO</span></div></div>' +
      '<div class="cta-row"><button type="button" class="btn" id="tb-again">↺ Jogar de novo</button>' +
      '<button type="button" class="btn ghost" id="tb-errors">📕 Abrir o caderno</button></div>' +
      '<div class="cta-row"><button type="button" class="btn ghost" id="tb-map">Voltar ao mapa</button></div></div>';
    beep([660, 880, 1100]);
    document.getElementById("tb-back").addEventListener("click", goMap);
    document.getElementById("tb-map").addEventListener("click", goMap);
    document.getElementById("tb-again").addEventListener("click", startTraceback);
    document.getElementById("tb-errors").addEventListener("click", startErrors);
    return;
  }
  s.answered = false;
  var item = s.items[s.idx];
  var pct = Math.round((s.idx / s.items.length) * 100);
  el.innerHTML =
    '<button type="button" class="back" id="tb-back">← Voltar ao mapa</button>' +
    '<div class="screen-head"><div class="kicker" style="color:var(--red)">🐛 Erro real · traceback</div>' +
    '<h2>' + esc(item.title) + '</h2>' +
    '<p>Caso ' + (s.idx+1) + ' de ' + s.items.length + ' · acertos: ' + s.correct +
      '. Leia o erro completo — a última linha é a pista principal. Qual é a causa?</p></div>' +
    '<div class="progress" style="margin-top:14px"><i style="width:' + pct + '%"></i></div>' +
    '<div class="codeblock traceback qcode">' + esc(item.code) + '</div>' +
    '<div class="options">' + item.options.map(function(opt, i){
        return '<button type="button" class="opt" data-tb-opt="' + i + '">' +
          '<span class="letter">' + "ABCD"[i] + '</span><span>' + esc(opt) + '</span></button>';
      }).join("") + '</div>' +
    '<div class="feedback" id="tb-feedback" aria-live="polite"></div>';
  document.getElementById("tb-back").addEventListener("click", goMap);
  el.querySelectorAll("[data-tb-opt]").forEach(function(btn){
    btn.addEventListener("click", function(){
      if(s.answered) return;
      s.answered = true;
      var chosen = Number(btn.getAttribute("data-tb-opt"));
      var ok = chosen === item.answer;
      el.querySelectorAll("[data-tb-opt]").forEach(function(b){
        b.disabled = true;
        var i = Number(b.getAttribute("data-tb-opt"));
        if(i === item.answer) b.classList.add("correct");
        else if(i === chosen) b.classList.add("wrong");
      });
      logAnswer("detective", ok, "traceback: " + item.title, "");
      state.totalAnswered++;
      var gained = 0;
      if(ok){
        state.totalCorrect++;
        s.correct++;
        gained = 12;
        s.xp += gained;
        state.xp += gained;
        soundOk();
      }else{
        recordError({ type:"traceback", phaseId:"", q:item.title, code:item.code,
          options:item.options, answer:item.answer,
          why:item.why + " " + item.keyLinePt });
        soundNo();
      }
      renderStats();
      var last = s.idx === s.items.length - 1;
      var fb = document.getElementById("tb-feedback");
      fb.className = "feedback show " + (ok ? "ok" : "no");
      fb.innerHTML =
        '<h3>' + (ok ? "✓ Causa encontrada! +" + gained + " XP" : "✗ Não é essa a causa") + '</h3>' +
        '<p>' + esc(item.why) + translationLine(item.keyLinePt) + '</p>' +
        '<button type="button" class="btn" id="tb-next">' + (last ? "Ver resultado" : "Próximo caso →") + '</button>';
      document.getElementById("tb-next").addEventListener("click", function(){
        s.idx++; renderTracebackItem(); window.scrollTo(0,0);
      });
      fb.scrollIntoView({behavior:"smooth", block:"nearest"});
    });
  });
}

/* =====================================================================
   SIMULADOR DE DAILY — ontem, hoje e bloqueios, com palavras-chave
   ===================================================================== */
var SIM_PARTS = [
  { id:"yesterday", label:"1 · Yesterday — o que você fez ontem",
    hint:"Comece com “Yesterday, I worked on...” (ontem, eu trabalhei em...)",
    model:"Yesterday, I worked on the sales dashboard and fixed the revenue chart.",
    modelPt:"Ontem, trabalhei no dashboard de vendas e corrigi o gráfico de receita.",
    checks:[
      { re:/\byesterday\b/i, tip:"comece com Yesterday (ontem)" },
      { re:/\b(worked|finished|fixed|created|built|analy[sz]ed|cleaned|studied|learned|did|made|sent|checked)\b/i,
        tip:"use um verbo no passado: worked, finished, fixed, created..." }
    ] },
  { id:"today", label:"2 · Today — o que você fará hoje",
    hint:"Comece com “Today, I will...” (hoje, eu vou...) ou “I'm working on...”",
    model:"Today, I will finish the ETL pipeline and test the output.",
    modelPt:"Hoje, vou terminar o pipeline de ETL e testar a saída.",
    checks:[
      { re:/\btoday\b/i, tip:"comece com Today (hoje)" },
      { re:/\b(will|working|finish|start|continue|study|learn|build|fix|test|check|send)\b/i,
        tip:"diga a ação de hoje: will finish, working on, start..." }
    ] },
  { id:"blockers", label:"3 · Blockers — bloqueios (ou nenhum)",
    hint:"“No blockers from my side today.” ou “I'm blocked by...” (estou bloqueado por...)",
    model:"No blockers from my side today.",
    modelPt:"Sem bloqueios da minha parte hoje.",
    checks:[
      { re:/\b(blocker|blockers|blocked|help|waiting|access|problem|none|nothing|issue)\b/i,
        tip:"fale do bloqueio: no blockers, I'm blocked by..., I need help..." }
    ] }
];
function startSim(){
  var done = state.dailySimDate === todayKey();
  document.getElementById("screen-sim").innerHTML =
    '<button type="button" class="back" id="sim-back">← Voltar ao mapa</button>' +
    '<div class="screen-head"><div class="kicker" style="color:#ff6b9d">🎙️ Simulador de daily</div>' +
    '<h2>Sua daily em inglês</h2>' +
    '<p>Escreva ou fale as três falas como numa reunião de verdade. O app confere as palavras-chave de cada parte e mostra o modelo com a tradução logo abaixo.' +
      (done ? " Você já ganhou o XP de hoje — pode praticar de novo à vontade." : " Vale até +15 XP, uma vez por dia.") + '</p></div>' +
    SIM_PARTS.map(function(part){
      return '<div class="sim-field">' +
        '<label for="sim-' + part.id + '">' + esc(part.label) + '<span>' + esc(part.hint) + '</span></label>' +
        '<textarea class="sim-input" id="sim-' + part.id + '" rows="2" lang="en" ' +
          'placeholder="Write in English..." aria-label="' + esc(part.label) + '"></textarea>' +
        '<div class="listen-row" style="margin-top:9px">' +
          '<button type="button" class="listen mic" data-sim-mic="' + part.id + '">🎤 Falar e preencher</button>' +
          '<button type="button" class="listen slow" data-say="' + esc(part.model) + '" data-rate="0.75">' + SPK + ' Ouvir o modelo pausado</button>' +
        '</div>' +
        '<div class="sim-check" id="sim-check-' + part.id + '" aria-live="polite"></div>' +
      '</div>';
    }).join("") +
    '<div class="cta-row"><button type="button" class="btn" id="sim-check-btn">✓ Conferir minha daily</button></div>' +
    '<div id="sim-result"></div>';
  showScreen("screen-sim");
  document.getElementById("sim-back").addEventListener("click", goMap);
  document.querySelectorAll("[data-sim-mic]").forEach(function(btn){
    btn.addEventListener("click", function(){
      simDictate(btn.getAttribute("data-sim-mic"), btn);
    });
  });
  document.getElementById("sim-check-btn").addEventListener("click", checkSim);
}
function simDictate(partId, btn){
  var Rec = window.SpeechRecognition || window.webkitSpeechRecognition;
  if(!Rec){
    toast("Este navegador não reconhece voz. No Chrome (Linux/Android) o microfone funciona; por enquanto, escreva sua fala.");
    return;
  }
  var rec = new Rec();
  rec.lang = "en-US";
  rec.interimResults = false;
  var original = btn.innerHTML;
  btn.classList.add("listening");
  btn.innerHTML = "🎤 Ouvindo… fale sua frase";
  rec.onresult = function(ev){
    var field = document.getElementById("sim-" + partId);
    if(field) field.value = ev.results[0][0].transcript;
  };
  rec.onerror = function(ev){
    toast(ev.error === "not-allowed"
      ? "Microfone bloqueado. Libere o microfone para este site nas configurações do navegador."
      : "Não consegui ouvir agora (" + ev.error + "). Tente de novo ou escreva.");
  };
  rec.onend = function(){ btn.classList.remove("listening"); btn.innerHTML = original; };
  try{ rec.start(); }catch(e){ btn.classList.remove("listening"); btn.innerHTML = original; }
}
function checkSim(){
  var firstToday = state.dailySimDate !== todayKey();
  var okCount = 0;
  SIM_PARTS.forEach(function(part){
    var field = document.getElementById("sim-" + part.id);
    var text = field ? field.value.trim() : "";
    var missing = part.checks.filter(function(c){ return !c.re.test(text); });
    var ok = text.length >= 8 && missing.length === 0;
    if(ok) okCount++;
    if(firstToday) logAnswer("speaking", ok, "daily-sim: " + part.id, 5);
    var box = document.getElementById("sim-check-" + part.id);
    box.className = "sim-check " + (ok ? "ok" : "no");
    box.innerHTML =
      (ok ? "✓ Boa! Palavras-chave no lugar. "
          : text.length < 8 ? "✗ Escreva ou fale sua frase primeiro. "
          : "✗ Quase: " + missing.map(function(c){ return c.tip; }).join("; ") + ". ") +
      '<br><strong>Modelo:</strong> ' + esc(part.model) +
      translationLine(part.modelPt);
  });
  var gained = 0;
  if(firstToday && okCount > 0){
    gained = okCount * 5;
    state.xp += gained;
    state.dailySimDate = todayKey();
    soundOk();
  }else if(okCount === 3){
    soundOk();
  }else{
    soundNo();
  }
  if(firstToday && okCount === 0) state.dailySimDate = todayKey(); /* tentativa do dia registrada */
  renderStats();
  document.getElementById("sim-result").innerHTML =
    '<div class="result" style="margin-top:22px">' +
    '<div class="big-stars">' + (okCount === 3 ? "★★★" : okCount === 2 ? "★★" : okCount === 1 ? "★" : "☆") + '</div>' +
    '<h2>' + (okCount === 3 ? "Daily completa! 🎉" : okCount + " de 3 falas prontas") + '</h2>' +
    '<p>' + (okCount === 3
      ? "Ontem, hoje e bloqueios em inglês — é exatamente assim que a daily funciona. Repita em voz alta ouvindo os modelos pausados."
      : "Ajuste as falas marcadas usando os modelos e confira de novo. Amanhã vale XP outra vez.") +
      (gained ? " Você ganhou +" + gained + " XP." : "") + '</p>' +
    '<div class="cta-row"><button type="button" class="btn ghost" id="sim-phrases">💬 Ver frases de daily &amp; entrevista</button>' +
    '<button type="button" class="btn ghost" id="sim-map">Voltar ao mapa</button></div></div>';
  document.getElementById("sim-phrases").addEventListener("click", function(){ renderPhrases(); });
  document.getElementById("sim-map").addEventListener("click", goMap);
  document.getElementById("sim-result").scrollIntoView({behavior:"smooth", block:"nearest"});
}

/* =====================================================================
   BACKUP (JSON) E HISTÓRICO (CSV) — baixar/restaurar o progresso
   ===================================================================== */
function downloadFile(filename, content, type){
  var blob = new Blob([content], { type: type || "application/json;charset=utf-8" });
  var url = URL.createObjectURL(blob);
  var a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(function(){ URL.revokeObjectURL(url); }, 1500);
}
function exportBackup(){
  saveProgress();
  var payload = progressPayload();
  payload.exportedAt = new Date().toISOString();
  downloadFile("dataeng-quest-backup.json", JSON.stringify(payload, null, 2));
  toast("⬇ Backup baixado: " + state.xp + " XP, Fase " + state.unlocked +
    " liberada. Guarde o arquivo e importe no outro aparelho.");
}
var pendingImport = null;
function wireBackup(){
  var fileInput = document.getElementById("import-file");
  var confirmBox = document.getElementById("import-confirm");
  document.getElementById("btn-export").addEventListener("click", exportBackup);
  document.getElementById("btn-import").addEventListener("click", function(){ fileInput.click(); });
  fileInput.addEventListener("change", function(){
    var file = fileInput.files && fileInput.files[0];
    fileInput.value = "";
    if(!file) return;
    var reader = new FileReader();
    reader.onload = function(){
      var data = null;
      try{ data = JSON.parse(String(reader.result || "")); }catch(e){ data = null; }
      if(!data || (data.v !== 1 && data.v !== 2) || (data.app && data.app !== "dataeng-quest")){
        toast("Esse arquivo não é um backup válido do DataEng Quest.");
        return;
      }
      pendingImport = data;
      var when = data.exportedAt || data.savedAt || "";
      document.getElementById("import-confirm-text").textContent =
        "Importar este backup? Ele tem " + clampInt(data.xp, 0, 1000000) + " XP e a Fase " +
        clampInt(data.unlocked, 1, PHASES.length) + " liberada" +
        (when ? " (salvo em " + String(when).slice(0, 10).split("-").reverse().join("/") + ")" : "") +
        ". Isso substitui o progresso atual deste aparelho (" + state.xp + " XP).";
      confirmBox.classList.add("show");
      confirmBox.scrollIntoView({behavior:"smooth", block:"nearest"});
    };
    reader.onerror = function(){ toast("Não consegui ler esse arquivo. Tente de novo."); };
    reader.readAsText(file);
  });
  document.getElementById("import-yes").addEventListener("click", function(){
    if(!pendingImport) return;
    var data = pendingImport;
    pendingImport = null;
    confirmBox.classList.remove("show");
    if(!applyProgress(data)){
      toast("Backup inválido: nada foi alterado.");
      return;
    }
    setSpeed(speed, true);
    saveProgress();
    renderStats();
    renderMap();
    toast("⬆ Backup importado: " + state.xp + " XP · Fase " + state.unlocked + " liberada. Bom estudo!");
  });
  document.getElementById("import-no").addEventListener("click", function(){
    pendingImport = null;
    confirmBox.classList.remove("show");
    toast("Importação cancelada. Seu progresso continua como estava.");
  });
}
function csvCell(v){
  var s = String(v == null ? "" : v);
  return /[",\n;]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}
/* CSV por dia: uma linha por dia, colunas por habilidade (p/ Python/SQL/BI) */
function exportCsv(){
  var keys = Object.keys(state.dailyLog).sort();
  if(keys.length === 0){
    toast("Ainda não há histórico para exportar. Jogue um desafio primeiro.");
    return;
  }
  var header = ["date","xp","answered","correct","accuracy_percent"];
  SKILLS.forEach(function(s){
    header.push(s[0] + "_answered", s[0] + "_correct");
  });
  var lines = [header.join(",")];
  keys.forEach(function(k){
    var d = state.dailyLog[k];
    var row = [k, d.xp, d.answered, d.correct,
      d.answered ? Math.round((d.correct / d.answered) * 100) : ""];
    SKILLS.forEach(function(s){
      var m = d.modes[s[0]] || { answered:0, correct:0 };
      row.push(m.answered, m.correct);
    });
    lines.push(row.map(csvCell).join(","));
  });
  downloadFile("dataeng-quest-estudos-por-dia.csv", "\ufeff" + lines.join("\n"), "text/csv;charset=utf-8");
  toast("⬇ CSV por dia baixado (" + keys.length + " dias). Analise no Python, SQL ou Power BI.");
}
/* CSV de tentativas: uma linha por resposta */
function exportAttemptsCsv(){
  if(state.attemptLog.length === 0){
    toast("Ainda não há tentativas para exportar. Jogue um desafio primeiro.");
    return;
  }
  var lines = ["datetime,date,skill,correct,item,phase"];
  state.attemptLog.forEach(function(a){
    lines.push([a.at, a.date, a.skill, a.ok, a.item, a.phase].map(csvCell).join(","));
  });
  downloadFile("dataeng-quest-tentativas.csv", "\ufeff" + lines.join("\n"), "text/csv;charset=utf-8");
  toast("⬇ CSV de tentativas baixado (" + state.attemptLog.length + " respostas).");
}

/* =====================================================================
   ATALHOS DE TECLADO (PC): 1–4 respondem, R/Espaço repetem o áudio,
   Enter avança. Não interfere ao digitar nos campos do simulador.
   ===================================================================== */
document.addEventListener("keydown", function(ev){
  if(ev.metaKey || ev.ctrlKey || ev.altKey) return;
  var target = ev.target;
  var typing = target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" ||
    target.tagName === "SELECT" || target.isContentEditable);
  if(typing) return;
  var active = document.querySelector(".screen.active");
  if(!active) return;
  var key = ev.key;
  if(key >= "1" && key <= "4"){
    if(dailySession && dailySession.paused) return;
    var opts = active.querySelectorAll(
      "[data-opt]:not(:disabled), [data-listen-opt]:not(:disabled), " +
      "[data-daily-opt]:not(:disabled), [data-err-opt]:not(:disabled), [data-tb-opt]:not(:disabled)");
    var btn = opts[Number(key) - 1];
    if(btn){ ev.preventDefault(); btn.click(); }
    return;
  }
  if(key === "r" || key === "R" || key === " "){
    ev.preventDefault();
    if(lastSay){ speak(lastSay.text, lastSay.rate); return; }
    var hear = active.querySelector(".big-listen, .fword, .word, [data-say]");
    if(hear) hear.click();
    return;
  }
  if(key === "Enter"){
    if(dailySession && dailySession.paused) return;
    var ids = ["btn-next","listen-next","daily-next","err-next","tb-next",
               "rev-show","daily-show","err-show","daily-start"];
    for(var i=0;i<ids.length;i++){
      var next = active.querySelector("#" + ids[i]);
      if(next && !next.disabled){ ev.preventDefault(); next.click(); return; }
    }
  }
});

/* =====================================================================
   LIGAÇÕES GERAIS: clique-para-ouvir, velocidade e recomeçar
   ===================================================================== */
document.addEventListener("click", function(ev){
  var mic = ev.target.closest ? ev.target.closest("[data-speak-check]") : null;
  if(mic){
    checkPronunciation(mic.getAttribute("data-speak-check"), Number(mic.getAttribute("data-phase")), mic);
    return;
  }
  var el = ev.target.closest ? ev.target.closest("[data-say]") : null;
  if(!el) return;
  var rate = el.getAttribute("data-rate");
  speak(el.getAttribute("data-say"), rate ? parseFloat(rate) : undefined);
});
document.getElementById("btn-review").addEventListener("click", function(){ startReview(false); });
document.getElementById("btn-daily").addEventListener("click", startDaily);
document.getElementById("btn-listen").addEventListener("click", startListen);
document.getElementById("btn-phrases").addEventListener("click", function(){ renderPhrases(); });
document.getElementById("btn-errors").addEventListener("click", startErrors);
document.getElementById("btn-traceback").addEventListener("click", startTraceback);
document.getElementById("btn-sim").addEventListener("click", startSim);
wireBackup();

var btnNormal = document.getElementById("speed-normal");
var btnSlow = document.getElementById("speed-slow");
function setSpeed(v, silent){
  speed = v;
  btnNormal.classList.toggle("on", v === 1);
  btnSlow.classList.toggle("on", v === 0.75);
  btnNormal.setAttribute("aria-pressed", v === 1 ? "true" : "false");
  btnSlow.setAttribute("aria-pressed", v === 0.75 ? "true" : "false");
  saveProgress(); /* a velocidade preferida também fica salva */
  if(!silent) speak(v === 1 ? "Normal speed." : "Paused speed. Listen, and repeat after me.", v);
}
btnNormal.addEventListener("click", function(){ setSpeed(1); });
btnSlow.addEventListener("click", function(){ setSpeed(0.75); });

/* Recomeçar apaga o progresso salvo: pede um segundo toque para confirmar */
var resetArmed = false, resetTimer = null;
document.getElementById("btn-reset").addEventListener("click", function(){
  var btn = document.getElementById("btn-reset");
  if(!resetArmed){
    resetArmed = true;
    btn.textContent = "⚠ Toque de novo para apagar tudo";
    toast("Isso apaga XP, fases liberadas, estrelas e revisões salvas neste aparelho.");
    clearTimeout(resetTimer);
    resetTimer = setTimeout(function(){
      resetArmed = false;
      btn.textContent = "↺ Recomeçar do zero";
    }, 5000);
    return;
  }
  clearTimeout(resetTimer);
  resetArmed = false;
  btn.textContent = "↺ Recomeçar do zero";
  state.xp = 0; state.streak = 0; state.bestStreak = 0;
  state.unlocked = 1; state.results = {};
  state.mastery = {}; state.spoken = {}; state.attempts = {};
  state.dailyLog = {}; state.skillStats = {};
  state.attemptLog = []; state.errorNotebook = []; state.dailySimDate = "";
  state.totalAnswered = 0; state.totalCorrect = 0;
  state.xpToday = 0; state.xpDate = ""; state.dayStreak = 0; state.lastStudyDate = "";
  state.dailyDoneDate = ""; state.dailySessions = 0; state.listenBestSpeed = 0;
  stopDailyTimer(); dailySession = null; listenSession = null;
  lastKnownXp = 0;
  try{ localStorage.removeItem(STORAGE_KEY); }catch(e){ /* segue e salva o zero abaixo */ }
  renderStats(); renderMap();
  toast("Progresso zerado. Boa jornada, do A1 ao C1 + SQL & Power BI!");
});

/* =====================================================================
   INSTALAR COMO APP (PWA) — manifesto + ícones em assets/
   Se o navegador oferecer a instalação direta, usamos o prompt dele;
   senão, mostramos o passo a passo do aparelho.
   ===================================================================== */
var deferredInstall = null;
var btnInstall = document.getElementById("btn-install");
var installHelp = document.getElementById("install-help");
function isStandalone(){
  return (window.matchMedia && window.matchMedia("(display-mode: standalone)").matches) ||
         window.navigator.standalone === true;
}
if(isStandalone()) btnInstall.hidden = true; /* já está rodando como app */
window.addEventListener("beforeinstallprompt", function(ev){
  ev.preventDefault();
  deferredInstall = ev;
  btnInstall.hidden = false;
  btnInstall.textContent = "📲 Instalar app";
});
window.addEventListener("appinstalled", function(){
  deferredInstall = null;
  btnInstall.hidden = true;
  installHelp.hidden = true;
  toast("🎉 DataEng Quest instalado! Abra pelo ícone na tela inicial.");
});
btnInstall.addEventListener("click", function(){
  if(deferredInstall){
    var installEvent = deferredInstall;
    deferredInstall = null;
    var showInstallPrompt = installEvent.prompt.bind(installEvent); /* API de instalação do PWA */
    showInstallPrompt();
    if(installEvent.userChoice){
      installEvent.userChoice.then(function(choice){
        if(choice && choice.outcome !== "accepted")
          toast("Sem problema: dá para instalar depois pelo menu do navegador.");
      });
    }
    return;
  }
  installHelp.hidden = !installHelp.hidden;
  btnInstall.setAttribute("aria-expanded", installHelp.hidden ? "false" : "true");
  if(!installHelp.hidden) installHelp.scrollIntoView({behavior:"smooth", block:"nearest"});
});

/* Service worker do PWA: cache do app para abertura rápida/offline.
   Tenta o escopo da página; se o servidor só permitir o escopo de
   assets/, registra nesse escopo mesmo. Falha aqui nunca quebra o jogo. */
if("serviceWorker" in navigator && /^https?:$/.test(window.location.protocol)){
  var hadController = !!navigator.serviceWorker.controller;
  var updateShown = false;
  function showUpdateBar(){
    if(updateShown || !hadController) return; /* primeira instalação não é atualização */
    updateShown = true;
    document.getElementById("update-bar").classList.add("show");
  }
  document.getElementById("update-reload").addEventListener("click", function(){
    window.location.reload();
  });
  navigator.serviceWorker.addEventListener("controllerchange", showUpdateBar);
  window.addEventListener("load", function(){
    navigator.serviceWorker.register("sw.js", { scope: "./" })
      .catch(function(){ return navigator.serviceWorker.register("sw.js"); })
      .then(function(reg){
        if(!reg) return;
        reg.addEventListener("updatefound", function(){
          var worker = reg.installing;
          if(!worker) return;
          worker.addEventListener("statechange", function(){
            if(worker.state === "installed") showUpdateBar();
          });
        });
      })
      .catch(function(){ /* sem service worker: manifesto + atalho continuam valendo */ });
  });
}

/* Salva também ao sair/trocar de app, por segurança */
window.addEventListener("pagehide", saveProgress);
document.addEventListener("visibilitychange", function(){
  if(document.visibilityState === "hidden"){
    pauseDaily(true); /* o timer de 10 min não corre com o app em segundo plano */
    saveProgress();
  }
});

/* Início: restaura o progresso salvo neste aparelho, se houver */
var hadProgress = loadProgress();
setSpeed(speed, true);
renderStats();
renderMap();
if(hadProgress){
  toast("Bem-vindo de volta! Progresso restaurado: " + state.xp + " XP · Fase " + state.unlocked + " liberada.");
}
