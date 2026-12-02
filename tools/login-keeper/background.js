// 살림템 로그인 유지 (2026-11-30 사장님 "웹페이지 로그아웃 안 되게끔" - 범위는 도매꾹·1688 만).
// 하는 일: 3시간마다 두 사이트 첫 화면을 한 번씩 불러 로그인 유지 시간을 늘리고, 끊겼으면 아이콘에 "!" 를 띄운다.
// 하지 않는 일: 로그인·비밀번호 입력, 쿠팡(윙 포함) 접속, 사람 확인(캡차) 풀기, 요청 머리말 바꾸기.
const PERIOD_MIN = 180;
const CAPTCHA_REST_MS = 48 * 60 * 60 * 1000; // 1688 사람 확인이 뜨면 이틀 쉰다
const ALARM = "keep";

const SITES = {
  domeggook: { label: "도매꾹", url: "https://domeggook.com/main/", loginUrl: "https://domeggook.com/" },
  ali1688: { label: "1688", url: "https://www.1688.com/", loginUrl: "https://www.1688.com/" },
};

async function getState() {
  const { state } = await chrome.storage.local.get("state");
  return state || {};
}

async function checkDomeggook() {
  const res = await fetch(SITES.domeggook.url, { credentials: "include", cache: "no-store" });
  if (!res.ok) return { status: "unknown", note: "응답 " + res.status };
  const html = new TextDecoder("euc-kr").decode(await res.arrayBuffer());
  if (html.includes("로그아웃") || /logout/i.test(html)) return { status: "in" };
  if (html.includes("mem_formNormal.php")) return { status: "out" }; // 회원가입 버튼은 로그아웃 상태에서만 보인다
  return { status: "unknown", note: "화면에서 표시를 못 찾음" };
}

async function check1688(prev) {
  if (prev && prev.restUntil && Date.now() < prev.restUntil) {
    return { status: "rest", restUntil: prev.restUntil, note: "사람 확인 창이 떠서 쉬는 중" };
  }
  const res = await fetch(SITES.ali1688.url, { credentials: "include", cache: "no-store" });
  const finalUrl = res.url || "";
  if (/punish|captcha|_____tmd_____/i.test(finalUrl)) {
    return { status: "rest", restUntil: Date.now() + CAPTCHA_REST_MS, note: "사람 확인 창이 떠서 이틀 쉼" };
  }
  await res.arrayBuffer();
  const c = await chrome.cookies.get({ url: "https://www.1688.com/", name: "__cn_logon__" });
  if (c && c.value === "true") return { status: "in" };
  if (c || /login\./i.test(finalUrl)) return { status: "out" };
  return { status: "unknown", note: "로그인 표시 쿠키가 없음" };
}

async function runAll() {
  const state = await getState();
  const jobs = { domeggook: checkDomeggook, ali1688: () => check1688(state.ali1688) };
  for (const key of Object.keys(jobs)) {
    let r;
    try {
      r = await jobs[key]();
    } catch (e) {
      r = { status: "unknown", note: "연결 실패" };
    }
    r.at = Date.now();
    // 로그인이 끊긴 순간(또는 쉬기 시작한 순간) 한 번만 화면 알림을 띄운다 - 아이콘의 "!" 만으로는 놓친다(12/2 에 1688 이 끊긴 걸 영상 받다가 알았음)
    const was = state[key] && state[key].status;
    if ((r.status === "out" || r.status === "rest") && was !== r.status) {
      chrome.notifications.create("keep-" + key, {
        type: "basic",
        iconUrl: "icon.png",
        title: "살림템 로그인 유지",
        message: SITES[key].label + (r.status === "out" ? " 로그인이 끊겼어요. 다시 로그인해 주세요." : " 사람 확인 창이 떠서 이틀 쉽니다."),
        requireInteraction: true,
      });
    }
    if (r.status === "in") r.lastIn = r.at;
    else if (state[key] && state[key].lastIn) r.lastIn = state[key].lastIn;
    state[key] = r;
  }
  await chrome.storage.local.set({ state });
  const bad = Object.values(state).some((s) => s.status === "out" || s.status === "rest");
  await chrome.action.setBadgeText({ text: bad ? "!" : "" });
  await chrome.action.setBadgeBackgroundColor({ color: "#D93025" });
  return state;
}

function arm() {
  chrome.alarms.get(ALARM, (a) => {
    if (!a) chrome.alarms.create(ALARM, { delayInMinutes: 1, periodInMinutes: PERIOD_MIN });
  });
}

chrome.runtime.onInstalled.addListener(arm);
chrome.runtime.onStartup.addListener(arm);
chrome.alarms.onAlarm.addListener((a) => {
  if (a.name === ALARM) runAll();
});
chrome.runtime.onMessage.addListener((msg, _sender, reply) => {
  if (msg === "check") {
    runAll().then(reply);
    return true;
  }
});
chrome.notifications.onClicked.addListener((id) => {
  const key = id.replace("keep-", "");
  if (SITES[key]) chrome.tabs.create({ url: SITES[key].loginUrl });
  chrome.notifications.clear(id);
});
