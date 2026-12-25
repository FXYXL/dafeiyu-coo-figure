/**
 * 正式随包回归门禁：验证说话状态判断、情绪保持态贴图续航与句中覆盖、
 * 小剧场逐字打字机（60Hz/165Hz 省略号合并停顿与括号旁白静默）以及大嘴「嚼嚼嚼」口型。
 */
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import assert from 'node:assert/strict';

const packRoot = path.resolve(import.meta.dirname, '..');
const engineDir = process.argv[2] ? path.resolve(process.argv[2]) : null;
const checks = [];

// ---------- 1. 若传入引擎目录，验证真实 staged pet-app.js 中的 skit-typing-v2 ----------
if (engineDir) {
  const petApp = fs.readFileSync(path.join(engineDir, 'web/pet-app.js'), 'utf8').replaceAll('\r\n', '\n');
  const start = petApp.indexOf('// skit-typing-v2');
  const end = petApp.indexOf('/* ---------- body events → World ---------- */', start);
  assert(start >= 0 && end > start, 'pet-app.js 缺少 skit-typing-v2 补丁块');
  assert(petApp.includes('showSkitNote(d?.text, d?.seconds, d);'), 'pet-app.js 未透传 bubble 扩展字段');
  const block = petApp.slice(start, end);
  let T = 0;
  let talkCount = 0;
  let babbleChars = [];
  const sets = [];
  const fakeEl = {
    className: '',
    hidden: true,
    textContent: '',
    offsetWidth: 120,
    offsetHeight: 36,
    style: { setProperty() {} },
    classList: { remove() {}, add() {} },
  };
  const petCtx = {
    T,
    innerWidth: 1920,
    innerHeight: 1080,
    item: null,
    bubble: { hidden: true },
    prefs: { bubbleSize: 1 },
    document: { createElement: () => fakeEl },
    stage: { append() {} },
    at: () => ({ bubble: { x: 400, y: 300 } }),
    clamp: (v, a, b) => Math.max(a, Math.min(b, v)),
    f: (v) => String(v),
    sfx: { pop() {}, babble(ch) { babbleChars.push(ch); } },
    body: {
      set(s) { sets.push(s); },
      talk() { talkCount += 1; },
    },
    globalThis: {},
  };
  vm.createContext(petCtx);
  vm.runInContext(
    `${block}
    globalThis.skitApi = {
      show: (text, sec, extra) => showSkitNote(text, sec, extra),
      step: (dt) => { T += dt; stepSkitNote(dt); },
      getText: () => skitNote.textContent,
      isHidden: () => skitNote.hidden,
      getPause: () => skitNotePause,
      est: (text) => estimateSkitTypingSec(text),
    };`,
    petCtx,
  );
  const skitApi = petCtx.globalThis.skitApi;
  const runLine = (text, fps, extra = {}) => {
    talkCount = 0;
    babbleChars = [];
    sets.length = 0;
    skitApi.show(text, 4, extra);
    const dt = 1 / fps;
    let elapsed = 0;
    while (skitApi.getText().length < text.length && elapsed < 15) {
      skitApi.step(dt);
      elapsed += dt;
    }
    return { elapsed, talkCount, babbleChars: babbleChars.slice(), sets: sets.slice(), text: skitApi.getText() };
  };
  const r60 = runLine('每天只吃……十碗白饭', 60);
  const r165 = runLine('每天只吃……十碗白饭', 165);
  assert.equal(r60.text, '每天只吃……十碗白饭');
  assert.equal(r60.talkCount, 8, `应仅对 8 个有效字触发 talk，实际 ${r60.talkCount}`);
  assert(r60.sets.some((s) => s.skitTalkHost === true), 'showSkitNote 应通知 skitTalkHost=true');
  assert(Math.abs(r60.elapsed - r165.elapsed) < 0.05, `60Hz/165Hz 耗时漂移过大：${r60.elapsed} vs ${r165.elapsed}`);
  assert(Math.abs(r60.elapsed - skitApi.est('每天只吃……十碗白饭')) < 0.08, '真实打字耗时应与解析估计一致');

  const paren = runLine('……（翻页）', 60);
  assert.equal(paren.talkCount, 0, '括号旁白不应触发 body.talk()');
  assert.equal(paren.babbleChars.length, 0, '括号旁白不应发 babble');

  const chew = runLine('（嚼嚼嚼）', 60, { chew: true });
  assert.equal(chew.talkCount, 0, '嚼嚼嚼行不应触发普通说话 talk');
  assert.equal(chew.babbleChars.length, 0, '嚼嚼嚼行不应发说话 babble');

  skitApi.show('', 0, { clear: true });
  assert(skitApi.isHidden(), 'clear 事件应立即隐藏气泡');
  checks.push('staged pet-app.js skit-typing-v2 60Hz/165Hz 打字、省略号、旁白静默与 clear 通过');
}

// ---------- 2. 验证包内 kit、profile 与 live2d 正式集成逻辑 ----------
const kitSrc = fs.readFileSync(path.join(packRoot, 'runtime/kit/body.js'), 'utf8');
assert(kitSrc.includes('onSkitTalkHost'), 'runtime/kit/body.js 缺少 skitTalkHost 转发');

const profRaw = fs.readFileSync(path.join(packRoot, 'models/deepseek/profile.js'), 'utf8');
const profileObj = new Function(profRaw.replace('export default {', 'return {'))();
assert.equal(profileObj.skits.length, 19);
assert(profileObj.skits.find((s) => s.id === 'snack').steps.some((st) => st.mouth === 'chew'), 'snack 缺少 chew 标记');
assert(!profileObj.skits.some((s) => s.steps.some((st) => st.say?.includes('...'))), '小剧场台词不应保留英文连续句点');

const source = fs.readFileSync(path.join(packRoot, 'backends/live2d.js'), 'utf8').replaceAll('\r\n', '\n');
assert(source.includes('lifecycle-skit-integration-v1'), 'backends/live2d.js 缺少正式集成标记');
const cut = (a, b) => {
  const i = source.indexOf(a);
  const j = source.indexOf(b, i + a.length);
  assert(i >= 0 && j > i, `缺少源码段：${a} -> ${b}`);
  return source.slice(i, j);
};

const coreCode = [
  "  const isLidParam = (id) => id === 'ParamEyeLOpen' || id === 'ParamEyeROpen';",
  '  const isTexKey = (id) => /^key\\d+$/.test(id);',
  '  const layers = [];',
  '  const overlay = new Map();',
  '  const virtualParams = new Map();',
  '  const clipList = [];',
  '  const debugOverrides = new Map();',
  '  let clipHandHold = false;',
  '  const lidMul = { L: 1, R: 1 };',
  '  const lidAdd = { L: 0, R: 0 };',
  '  const POSE_IDS = new Set(["LeanInput", "AngleX", "AngleY", "AngleZ"]);',
  '  const poseTransitionEnabled = () => false;',
  '  const isPoseClip = () => false;',
  '  const composePose = () => false;',
  '  const useChannels = true;',
  '  let pendingMod = null, pendingLife = null, dirSide = 1;',
  '  let idlePoseWord = null, idleChannelWord = null, idleChannelUntil = 0, performingUntil = 0;',
  '  let lastWordAt = -99, bornAt = -99;',
  '  let ruaSessionNow = false, ruaW = 0, ruaMeltHold = 0, ruaSecHold = 0;',
  '  let lastSkitId = null, skit = null, skitSayUntil = 0;',
  '  const handParamIds = new Set(["Movement1", "Movement2", "Movement3"]);',
  '  const combos = profile.combos ?? {};',
  '  const paramActs = profile.paramActs ?? {};',
  '  const channelWords = new Set(Object.keys(paramActs));',
  '  const skits = profile.skits ?? [];',
  '  const audit = () => {};',
  '  const auditFlush = () => {};',
  '  const moodScale = () => 1;',
  '  const clearIdlePose = () => {};',
  '  const relaxChannels = (onlyHand) => { for (let n = layers.length - 1; n >= 0; n--) { if (layers[n].clip) continue; if (onlyHand && !layers[n].hand) continue; layers.splice(n, 1); } };',
  '  const overlaySet = (src, pid, def) => overlay.set(src + ":" + pid, { pid, t0: clockT - 1, dur: 30, in: 0.01, ...def });',
  '  const overlayClear = (src) => { for (const k of [...overlay.keys()]) if (k.startsWith(src + ":")) overlay.delete(k); };',
  '  const musicBusy = () => false;',
  '  const skitOk = () => true;',
  '  const mirrorPoke = (d) => d;',
  '  const wordTouchesClip = () => false;',
  '  const startGrassMouth = () => {};',
  '  const stopGrassTransfer = () => {};',
  cut('  function setLayer(', '\n  const layerHas = '),
  cut('  function dropParam(', '\n  function clearAllParams('),
  cut('  function dropSrc(', '\n  // 2.7 虚拟参数表'),
  cut('  // lifecycle-skit-integration-v1', '\n  // ---------- 听歌（判定层'),
  cut('  function startSkit(', '\n  /** rua 松手'),
  cut('  /** 小剧场「（嚼嚼嚼）」大嘴咀嚼口型', '\n  /** kit 的 doWord 入口'),
  cut('  function ruaProtectionActive(', '\n  function applyOneWord('),
  cut('  function applyOneWord(', '\n  /** 每帧把通道值写进模型'),
  cut('  function sampleKeys(', '\n  function applyChannel('),
  cut('  function envelope(', '\n  // ---------- Layer：一段表演（clip）----------'),
  cut('  const EMO_CLIPS = {', '\n  // ---------- 自动表演：落地、出场问候 ----------'),
  cut('  function stepClips(', '\n  function applyParamActs('),
].join('\n');

const allParamIds = [
  'key1', 'key2', 'key3', 'key4', 'key5', 'key6', 'key7', 'key8', 'key9', 'key10', 'key11', 'key12', 'key13',
  'LeanInput', 'AngleX', 'AngleY', 'AngleZ', 'PositionX', 'PositionY', 'PositionZ',
  'EyeSmile', 'REyeSquint', 'LEyeSquint', 'ParamEyeLOpen', 'ParamEyeROpen', 'ParamEyeBallX', 'ParamEyeBallY',
  'ParamMouthForm', 'ParamMouthOpenY', 'JawOpen', 'MouthPressLipOpen', 'Mouthpucker', 'MouthX', 'MouthFunnel',
  'CheeckPuff', 'BrowInnerUp', 'ParamBrowLY', 'ParamBrowRY', 'ParamBrowLAngle', 'ParamBrowRAngle',
  'Movement1', 'Movement2', 'Movement3', 'GrassMouth',
];
const values = new Map();
const bubbles = [];
const ctx = {
  profile: profileObj,
  values,
  bubbles,
  clockT: 10,
  frameDt: 0.05,
  LID_TAU: 0.15,
  ANGLE_TO_POS: { AngleX: 'PositionX', AngleY: 'PositionY', AngleZ: 'PositionZ' },
  VIRTUAL_KEYS: new Set(['ViewSquash', 'ViewRoll', 'ViewX', 'ViewY']),
  paramIndex: new Map(allParamIds.map((id) => [id, id])),
  resolveId: (k) => ({ FaceAngleX: 'AngleX', FaceAngleY: 'AngleY', FaceAngleZ: 'AngleZ', ParamMouthPressLipOpen: 'MouthPressLipOpen' }[k] ?? k),
  vtsOut: (k, v) => (k === 'AngleY' ? v * 1.5 : k === 'BrowInnerUp' ? v * 2 : k === 'MouthPressLipOpen' ? -v : k === 'MouthX' ? v / 0.8 : v),
  clamp: (v, a, b) => Math.max(a, Math.min(b, v)),
  setParamByName: (id, v) => values.set(id, v),
  addParam: (id, d) => values.set(id, (values.get(id) ?? 0) + d),
  model: {
    _model: {
      getParameterValueByIndex: (id) => values.get(id) ?? 0,
      setParameterValueByIndex: (id, v) => values.set(id, v),
      getParameterDefaultValueByIndex: () => 0,
    },
  },
  figure: {
    emitBubble(text, seconds, extra) { bubbles.push({ t: ctx.clockT, text, seconds, extra }); },
  },
  body: { set() {} },
  globalThis: {},
  queueMicrotask,
  console,
  Date,
};
vm.createContext(ctx);
vm.runInContext(
  `${coreCode}
  const bodyProxy = { do: (w, o) => actWord(w, null, o) };
  installWordCombinations(bodyProxy);
  const onSpeechStart = () => { inSpeech = true; lastSpeechStart = clockT; endWordCombination(); sentenceCount++; stopSkit('speech'); };
  const onSpeechEnd = () => { inSpeech = false; lastSpeechEnd = clockT; };
  globalThis.api = {
    body: bodyProxy,
    onSpeechStart,
    onSpeechEnd,
    onSkitTalkHost: (on) => { skitTalkHost = !!on; },
    startSkitById: (id) => {
      const def = skits.find((s) => s.id === id);
      skit = { def, t: 0, done: new Set() };
      skitLine = null;
      skitSayUntil = 0;
    },
    skitTalk,
    skitChewLevel,
    relaxChannels,
    step(dt) { clockT += dt; frameDt = dt; values.clear(); stepSkit(dt); stepClips(clockT); writeLayers(clockT, false); },
    val: (id) => values.get(id) ?? 0,
    clips: () => clipList.length,
    reset() {
      layers.length = 0; clipList.length = 0; overlay.clear(); values.clear(); bubbles.length = 0;
      skit = null; skitLine = null; skitTalkHost = false; inSpeech = false;
      lastSpeechStart = -99; lastSpeechEnd = -99; sentenceCount = 0; endWordCombination(); clockT = 10;
    },
  };`,
  ctx,
);
const api = ctx.globalThis.api;
const advance = (sec, dt = 0.05) => { for (let i = 0; i < Math.round(sec / dt); i++) api.step(dt); };

// 首句长话 8s 脸红保持 + 说完 2s 后柔和淡出
api.reset();
api.onSpeechStart();
api.body.do('blush');
advance(4.6);
assert.equal(api.clips(), 0);
assert.equal(api.val('key7'), 1);
advance(3.0);
assert.equal(api.val('key7'), 1);
api.onSpeechEnd();
advance(3.8);
assert.equal(api.val('key7'), 0);
checks.push('首句长话脸红保持与说完柔和淡出通过');

// 沉默 35s 后开口 + 句中动作不顶掉 + 句中换表情覆盖
advance(35);
api.onSpeechStart();
api.body.do('aggrieved');
advance(4.5);
assert.equal(api.val('key2'), 1);
assert.equal(api.val('key7'), 1);
api.body.do('nod');
advance(1.5);
assert.equal(api.val('key2'), 1);
assert.equal(api.val('key7'), 1);
api.body.do('angry');
advance(0.45);
assert(api.val('key1') > 0.95);
assert.equal(api.val('key2'), 0);
assert.equal(api.val('key7'), 0);
api.body.do('happy');
advance(0.35);
assert.equal(api.val('key1'), 0);
api.onSpeechEnd();
checks.push('沉默后续航、普通动作保留与句中换表情覆盖通过');

// 小剧场大嘴嚼嚼嚼与翻页旁白闭嘴、宿主接管互斥
api.reset();
api.startSkitById('snack');
advance(3.05);
let maxOpen = 0, maxPuff = 0;
for (let i = 0; i < 35; i++) {
  api.step(0.05);
  const c = api.skitChewLevel();
  if (c.open > maxOpen) maxOpen = c.open;
  if (c.puff > maxPuff) maxPuff = c.puff;
}
assert(maxOpen >= 0.85 && maxPuff >= 0.3, `嚼嚼嚼幅度不足：open=${maxOpen}, puff=${maxPuff}`);
api.reset();
api.startSkitById('doze');
advance(2.6);
for (let i = 0; i < 35; i++) { api.step(0.05); assert.equal(api.skitTalk(), 0); }
api.reset();
api.onSkitTalkHost(true);
api.startSkitById('detective');
for (let i = 0; i < 35; i++) { api.step(0.05); assert.equal(api.skitTalk(), 0); }
checks.push('小剧场大嘴嚼嚼嚼、翻页旁白闭嘴与宿主接管互斥通过');

console.log(JSON.stringify({ passed: true, checks }, null, 2));
