const SITES = [
  ["domeggook", "도매꾹", "https://domeggook.com/"],
  ["ali1688", "1688", "https://www.1688.com/"],
];
const WORD = { in: "로그인됨", out: "로그아웃", rest: "쉬는 중", unknown: "확인 못함" };

function when(ms) {
  if (!ms) return "아직 확인 전";
  const d = new Date(ms);
  const p = (n) => String(n).padStart(2, "0");
  return `${d.getMonth() + 1}/${d.getDate()} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

function draw(state) {
  const list = document.getElementById("list");
  list.textContent = "";
  for (const [key, label, url] of SITES) {
    const s = (state && state[key]) || { status: "unknown" };
    const row = document.createElement("div");
    row.className = "row";
    const left = document.createElement("div");
    const a = document.createElement("a");
    a.href = url;
    a.target = "_blank";
    a.textContent = label;
    const small = document.createElement("small");
    small.textContent = "확인 " + when(s.at) + (s.note ? " · " + s.note : "");
    left.append(a, small);
    const right = document.createElement("b");
    right.className = s.status;
    right.textContent = WORD[s.status] || s.status;
    row.append(left, right);
    list.append(row);
  }
}

chrome.storage.local.get("state").then(({ state }) => draw(state));
document.getElementById("now").addEventListener("click", async (e) => {
  e.target.disabled = true;
  e.target.textContent = "확인 중…";
  draw(await chrome.runtime.sendMessage("check"));
  e.target.disabled = false;
  e.target.textContent = "지금 확인";
});
