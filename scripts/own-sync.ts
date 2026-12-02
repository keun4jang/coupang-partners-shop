/**
 * 근사장 상품 목록 맞추기 (PC 전용, 하루 한 번 - 게시 대기열 scripts/real-publish-queue.sh 가 시작할 때 부른다).
 * 2026-12-02 사장님 "근사장과 이 프로젝트를 PC 안에서 자동으로 잇는다".
 *
 *   tsx scripts/own-sync.ts            → 근사장 스크립트를 돌려 목록을 새로 만들고 읽는다
 *   tsx scripts/own-sync.ts --no-run   → 근사장 스크립트는 돌리지 않고 지금 있는 목록만 읽는다
 *
 * 하는 일: (1) 근사장 쪽 video_push_list.py 실행(PC 파일만 읽는 스크립트) (2) 목록 읽기 + 마지막 사본 저장(renders/real/own-list.json)
 * (3) 손으로 적은 ownProducts.ts 와 합쳐, 고르는 순서(sold → viewed → new)대로 renders/real/own-candidates.txt 에 적는다.
 * 하지 않는 일: 인터넷·쿠팡 API·DB 쓰기·깃허브. 근사장 폴더의 파일을 고치지 않는다.
 * 근사장 쪽이 실패해도 종료값 0 으로 끝난다(영상 올리기를 막지 않는다) - 결과는 맨 아래 한 줄 "OWN_SYNC ..." 로 알린다.
 */
import fs from "node:fs";
import path from "node:path";
import { mergedOwnProducts, refreshOwnList } from "../src/lib/ownList";

const OUT = path.join("renders", "real", "own-candidates.txt");

function main() {
  const run = !process.argv.includes("--no-run");
  const ran = run ? refreshOwnList() : { ok: true, note: "실행 안 함" };
  const m = mergedOwnProducts();
  const picked = m.products.filter((p) => p.order !== undefined).sort((a, b) => a.order! - b.order!);
  const lines = [
    `# 근사장 상품 - 영상으로 밀 순서 (sold → viewed → new). 만든 때 ${new Date().toISOString()} · 목록 ${m.from}`,
    `# 칸: 순서 | reason | inv | code | 가격 | productId | vendorItemId | 이름 | 사진`,
    ...picked.map((p) => [p.order! + 1, p.reason, p.inv, p.code, p.price, p.productId, p.vendorItemId, p.name, /^https?:/.test(p.image) ? p.image : `https://image.coupangcdn.com/image/${p.image}`].join(" | ")),
    ...m.skipped.map((s) => `# 건너뜀(사진 못 찾음) | ${s.reason} | ${s.inv} | ${s.code} | ${s.name}`),
  ];
  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(OUT, lines.join("\n") + "\n");
  if (m.note) console.log(m.note);
  if (!ran.ok) console.log(`근사장 스크립트 실패: ${ran.note}`);
  const state = ran.ok && m.from === "live" ? "ok" : "fail";
  console.log(`OWN_SYNC ${state} · 목록 ${m.from} · 쓸 수 있는 상품 ${picked.length} · 사진 없어 건너뜀 ${m.skipped.length} · 전체 본인 상품 ${m.products.length}`);
}
try {
  main();
} catch (e) {
  console.log(`OWN_SYNC fail · ${(e as Error).message.slice(0, 200)}`);
}
