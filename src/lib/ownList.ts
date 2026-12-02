/**
 * 근사장(auto-business1) 이 PC 에 써 두는 "영상으로 밀 우리 상품 목록"을 읽어 손으로 적은 OWN_PRODUCTS 와 합친다.
 * (2026-12-02 사장님 "근사장과 이 프로젝트를 PC 안에서 자동으로 잇는다 - 사람도 Claude 도 깃허브도 없이")
 *
 * - PC 에서만 쓴다(fs 를 읽는다). 사이트(Vercel) 코드에서 import 하지 않는다 - 거기는 ownProducts.ts 만 쓴다.
 * - 근사장 폴더는 읽기만 한다. 목록을 새로 만드는 것도 근사장 쪽 스크립트를 부를 뿐이다(인터넷을 쓰지 않는 스크립트).
 * - 근사장 쪽이 실패하거나 파일이 없으면 마지막으로 읽은 목록(renders/real/own-list.json), 그것도 없으면 OWN_PRODUCTS 만으로 간다.
 * - 쿠팡 API 를 부르지 않는다. 사진 주소도 근사장 폴더의 등록 자료(coupang_payloads·agency_images)에서 찾는다.
 */
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { OWN_PRODUCTS, type Own } from "./ownProducts";

export type OwnReason = "sold" | "viewed" | "new";
export type OwnListItem = {
  inv: string;
  productId: string;
  vendorItemId: string;
  code: string;
  name: string;
  price: number;
  category: string;
  domestic: boolean;
  reason: OwnReason;
  views30: number | null;
  listed: string;
  /** 대표 사진 주소 - 근사장 파일에는 없고, 읽을 때 등록 자료에서 찾아 사본(renders/real/own-list.json)에 같이 적어 둔다 */
  image?: string;
};
export type OwnMerged = Own & { code?: string; reason?: OwnReason; order?: number };

const REASON_RANK: Record<OwnReason, number> = { sold: 0, viewed: 1, new: 2 };

export function ownListRoot(): string {
  return process.env.OWN_LIST_ROOT || path.resolve(process.cwd(), "..", "auto-business1");
}
const listFile = () => path.join(ownListRoot(), "data", "video_push", "own_products.json");
const CACHE = path.join("renders", "real", "own-list.json");

function parseList(text: string): OwnListItem[] {
  const j = JSON.parse(text) as { products?: unknown };
  if (!Array.isArray(j.products)) throw new Error("products 배열 없음");
  const out: OwnListItem[] = [];
  for (const p of j.products as Record<string, unknown>[]) {
    const inv = String(p.inv ?? "").trim();
    const productId = String(p.productId ?? "").trim();
    const vendorItemId = String(p.vendorItemId ?? "").trim();
    const reason = String(p.reason ?? "") as OwnReason;
    // 번호가 하나라도 빠진 줄은 버린다 - vendorItemId 없는 링크는 다른 판매자 옵션으로 갈 수 있다
    if (!/^\d{6,}$/.test(inv) || !/^\d+$/.test(productId) || !/^\d+$/.test(vendorItemId) || !(reason in REASON_RANK)) continue;
    out.push({
      inv,
      productId,
      vendorItemId,
      code: String(p.code ?? "").trim(),
      name: String(p.name ?? "").trim(),
      price: Number(p.price) || 0,
      category: String(p.category ?? "").trim() || "생활템",
      domestic: Boolean(p.domestic),
      reason,
      views30: typeof p.views30 === "number" ? p.views30 : null,
      listed: String(p.listed ?? ""),
      image: typeof p.image === "string" && /^https?:\/\//.test(p.image) ? p.image : undefined,
    });
  }
  return out;
}

/** 근사장 쪽 스크립트를 한 번 돌려 목록 파일을 새로 쓰게 한다. 실패해도 던지지 않는다. */
export function refreshOwnList(): { ok: boolean; note: string } {
  const script = path.join(ownListRoot(), "scripts", "video_push_list.py");
  if (!fs.existsSync(script)) return { ok: false, note: "근사장 스크립트 없음" };
  for (const py of ["python", "py"]) {
    const r = spawnSync(py, [script], { cwd: ownListRoot(), encoding: "utf8", timeout: 90_000, windowsHide: true, env: { ...process.env, PYTHONIOENCODING: "utf-8" } });
    if (r.error) continue; // 그 이름의 파이썬이 없으면 다음 이름으로
    if (r.status === 0) return { ok: true, note: (r.stdout || "").trim().split("\n").pop()?.slice(0, 200) ?? "" };
    return { ok: false, note: `종료값 ${r.status}: ${(r.stderr || "").trim().slice(-200)}` };
  }
  return { ok: false, note: "파이썬 실행 실패" };
}

/** 목록을 읽는다: 근사장 파일 → 안 되면 마지막으로 읽어 둔 사본 → 그것도 없으면 빈 목록. */
export function readOwnList(): { items: OwnListItem[]; from: "live" | "cache" | "none"; note: string } {
  try {
    const text = fs.readFileSync(listFile(), "utf8");
    const items = parseList(text);
    if (items.length === 0) throw new Error("쓸 수 있는 줄이 0개");
    // 사진 주소까지 채워서 사본을 남긴다 - 다음에 근사장 폴더를 통째로 못 읽어도 사본만으로 같은 목록이 나온다
    for (const it of items) it.image = findOwnImage(it.code) || undefined;
    try {
      fs.mkdirSync(path.dirname(CACHE), { recursive: true });
      fs.writeFileSync(CACHE, JSON.stringify({ savedAt: new Date().toISOString(), products: items }, null, 1));
    } catch {
      // 사본을 못 써도 이번 실행은 그대로 간다
    }
    return { items, from: "live", note: "" };
  } catch (e) {
    const why = (e as Error).message.slice(0, 120);
    try {
      const items = parseList(fs.readFileSync(CACHE, "utf8"));
      return { items, from: "cache", note: `근사장 목록을 못 읽어 마지막 사본 사용(${why})` };
    } catch {
      return { items: [], from: "none", note: `근사장 목록 없음(${why}) - ownProducts.ts 만 사용` };
    }
  }
}

/** 따옴표가 있는 CSV 한 덩어리 → 행 목록 */
function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let q = false;
  const s = text.replace(/^﻿/, "");
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (q) {
      if (c === '"' && s[i + 1] === '"') { cell += '"'; i++; }
      else if (c === '"') q = false;
      else cell += c;
    } else if (c === '"') q = true;
    else if (c === ",") { row.push(cell); cell = ""; }
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && s[i + 1] === "\n") i++;
      row.push(cell); cell = "";
      if (row.length > 1 || row[0] !== "") rows.push(row);
      row = [];
    } else cell += c;
  }
  if (cell !== "" || row.length) { row.push(cell); rows.push(row); }
  return rows;
}

/** 색 기호(끝의 영문 한 글자)를 뗀 기본 코드: KSJ-TBP01K → KSJ-TBP01 */
const baseCode = (code: string) => code.replace(/(?<=\d)[A-Z]$/, "");

let agencyImages: Map<string, string> | null = null;
function agencyImage(code: string): string {
  if (!agencyImages) {
    agencyImages = new Map();
    try {
      const rows = parseCsv(fs.readFileSync(path.join(ownListRoot(), "data", "agency_images.csv"), "utf8"));
      const h = rows[0] ?? [];
      const [iCode, iKind, iUrl, iCn] = ["판매자상품코드", "구분", "이미지URL", "중국어글자"].map((k) => h.indexOf(k));
      for (const r of rows.slice(1)) {
        const c = r[iCode];
        // 대표 사진 가운데 중국어 글자가 없는 첫 장만 쓴다
        if (!c || agencyImages.has(c) || r[iKind] !== "대표" || !/^https?:\/\//.test(r[iUrl] ?? "")) continue;
        if (iCn >= 0 && !(r[iCn] ?? "").startsWith("없음")) continue;
        agencyImages.set(c, r[iUrl]);
      }
    } catch {
      // 파일이 없으면 이 길은 건너뛴다
    }
  }
  return agencyImages.get(code) ?? agencyImages.get(baseCode(code)) ?? "";
}

/** 근사장 폴더의 등록 자료에서 대표 사진 주소를 찾는다(쿠팡에 올릴 때 쓴 사진). 못 찾으면 "". */
export function findOwnImage(code: string): string {
  for (const c of [code, baseCode(code)]) {
    // 해외 상품은 coupang_payloads/코드.json, 국내 상품은 domestic_payloads/코드.coupang.json
    for (const rel of [path.join("coupang_payloads", `${c}.json`), path.join("domestic_payloads", `${c}.coupang.json`)]) {
      try {
        const j = JSON.parse(fs.readFileSync(path.join(ownListRoot(), "data", rel), "utf8")) as {
          items?: { images?: { imageType?: string; vendorPath?: string }[] }[];
        };
        const imgs = j.items?.[0]?.images ?? [];
        const hit = imgs.find((m) => m.imageType === "REPRESENTATION") ?? imgs[0];
        if (hit?.vendorPath && /^https?:\/\//.test(hit.vendorPath)) return hit.vendorPath;
      } catch {
        // 없으면 다음 자리
      }
    }
  }
  return agencyImage(code);
}

const won = (n: number) => `${n.toLocaleString("ko-KR")}원`;

/**
 * 손으로 적은 OWN_PRODUCTS + 근사장 목록.
 * - 같은 inv 는 목록 쪽 가격·productId·vendorItemId 가 우선(이름·사진은 손으로 적은 것 유지).
 * - 목록에만 있는 상품은 사진을 찾은 것만 넣는다(못 찾으면 skipped).
 * - 순서 정보(reason·order)는 목록에 있는 상품에만 붙는다: sold → viewed → new, 같은 reason 안에서는 목록 순서.
 */
export function mergedOwnProducts(): { products: OwnMerged[]; skipped: OwnListItem[]; from: "live" | "cache" | "none"; note: string } {
  const { items, from, note } = readOwnList();
  const ordered = items
    .map((it, i) => ({ it, i }))
    .sort((a, b) => REASON_RANK[a.it.reason] - REASON_RANK[b.it.reason] || a.i - b.i)
    .map(({ it }, order) => ({ it, order }));
  const byInv = new Map(ordered.map((x) => [x.it.inv, x]));
  const products: OwnMerged[] = OWN_PRODUCTS.map((o) => {
    const hit = byInv.get(o.inv);
    if (!hit) return { ...o };
    const { it, order } = hit;
    return { ...o, price: it.price > 0 ? won(it.price) : o.price, productId: Number(it.productId), vendorItemId: Number(it.vendorItemId), code: it.code, reason: it.reason, order };
  });
  const have = new Set(OWN_PRODUCTS.map((o) => o.inv));
  const skipped: OwnListItem[] = [];
  for (const { it, order } of ordered) {
    if (have.has(it.inv)) continue;
    const image = it.image ?? "";
    if (!image || !it.name || it.price <= 0) {
      skipped.push(it);
      continue;
    }
    products.push({
      inv: it.inv,
      name: it.name,
      category: it.category,
      price: won(it.price),
      productId: Number(it.productId),
      vendorItemId: Number(it.vendorItemId),
      image,
      realOnly: true,
      code: it.code,
      reason: it.reason,
      order,
    });
  }
  return { products, skipped, from, note };
}
