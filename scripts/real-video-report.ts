/**
 * 실제 사용 영상 주간 성과 (읽기만) - 2026-11-30 주간 판정표용.
 * 실제 영상은 video_items 지표에 연결되지 않아서, 유튜브 채널의 최근 업로드를 직접 읽고
 * 제목으로 docs/real-videos/{번호}.json 과 짝지어 번호별 조회·유효 조회·끝까지 본 비율을 붙인다(/go 는 metrics 워크플로 번호별 표로 본다).
 * 호출: YouTube Data(채널 업로드 목록·videos.list)·Analytics 읽기. 쿠팡 API 는 부르지 않는다. 쓰기 없음.
 */
import dotenv from "dotenv";
dotenv.config({ path: ".env.local" });
dotenv.config();
import { readdirSync, readFileSync } from "node:fs";
import { google } from "googleapis";
import { loadYoutubeCredsFromSettings } from "../src/lib/youtube";

type Cfg = { number: number; own?: boolean; name?: string; title?: string };
const DAYS = 14;

async function main() {
  const cfgs: Cfg[] = readdirSync("docs/real-videos")
    .filter((f) => f.endsWith(".json"))
    .map((f) => JSON.parse(readFileSync(`docs/real-videos/${f}`, "utf8")) as Cfg);

  await loadYoutubeCredsFromSettings();
  const oauth2 = new google.auth.OAuth2(process.env.YOUTUBE_OAUTH_CLIENT_ID!, process.env.YOUTUBE_OAUTH_CLIENT_SECRET!);
  oauth2.setCredentials({ refresh_token: process.env.YOUTUBE_OAUTH_REFRESH_TOKEN! });
  const yt = google.youtube({ version: "v3", auth: oauth2 });
  const analytics = google.youtubeAnalytics({ version: "v2", auth: oauth2 });

  const ch = await yt.channels.list({ part: ["contentDetails"], mine: true });
  const uploads = ch.data.items?.[0]?.contentDetails?.relatedPlaylists?.uploads;
  if (!uploads) throw new Error("업로드 목록을 못 찾음");
  const since = Date.now() - DAYS * 86_400_000;
  const vids: { id: string; title: string; at: string }[] = [];
  let pageToken: string | undefined;
  for (let page = 0; page < 4; page++) {
    const r = await yt.playlistItems.list({ part: ["snippet", "contentDetails"], playlistId: uploads, maxResults: 50, pageToken });
    for (const it of r.data.items ?? []) {
      const at = it.contentDetails?.videoPublishedAt ?? it.snippet?.publishedAt ?? "";
      if (Date.parse(at) >= since) vids.push({ id: it.contentDetails!.videoId!, title: it.snippet?.title ?? "", at });
    }
    pageToken = r.data.nextPageToken ?? undefined;
    if (!pageToken) break;
  }

  // 지금 조회수(실시간) - Analytics 는 2~3일 늦게 채워져서 최근 영상이 0으로 보인다(2026-11-30 실측: 622번 Analytics 0 · 실제 122)
  const liveViews = new Map<string, number>();
  const statusNote = new Map<string, string>();
  for (let i = 0; i < vids.length; i += 50) {
    const r = await yt.videos.list({ part: ["statistics", "status", "contentDetails"], id: vids.slice(i, i + 50).map((v) => v.id) });
    for (const it of r.data.items ?? []) {
      liveViews.set(it.id!, Number(it.statistics?.viewCount ?? 0));
      // 공개 상태·처리 상태·제한(2026-11-30: 644번이 4일째 조회 0 - 제한이 걸렸는지 보려고 추가). 평소와 다를 때만 줄 끝에 붙인다.
      const st = it.status;
      const flags: string[] = [];
      if (st?.privacyStatus && st.privacyStatus !== "public") flags.push(`공개범위=${st.privacyStatus}`);
      if (st?.uploadStatus && st.uploadStatus !== "processed") flags.push(`처리=${st.uploadStatus}`);
      if (st?.rejectionReason) flags.push(`거절=${st.rejectionReason}`);
      if (st?.failureReason) flags.push(`실패=${st.failureReason}`);
      if (st?.madeForKids) flags.push("아동용");
      const cd = it.contentDetails;
      if (cd?.regionRestriction?.blocked?.length) flags.push(`차단국가 ${cd.regionRestriction.blocked.length}곳`);
      if (cd?.regionRestriction?.allowed) flags.push(`허용국가만 ${cd.regionRestriction.allowed.length}곳`);
      if (cd?.contentRating && Object.keys(cd.contentRating).length) flags.push(`등급=${JSON.stringify(cd.contentRating)}`);
      if (cd?.licensedContent) flags.push("저작권 등록 콘텐츠 표시");
      statusNote.set(it.id!, flags.join(" · "));
    }
  }
  const today = new Date().toISOString().slice(0, 10);
  console.log(`── 최근 ${DAYS}일 유튜브 업로드 ${vids.length}편 (실제 영상은 제목으로 번호 짝짓기) ──`);
  for (const v of vids.sort((a, b) => a.at.localeCompare(b.at))) {
    const cfg = cfgs.find((c) => c.title && (v.title.startsWith(c.title.slice(0, 12)) || c.title.startsWith(v.title.slice(0, 12))));
    let views = 0, engaged = 0, pct = 0, dur = 0;
    try {
      const res = await analytics.reports.query({
        ids: "channel==MINE", startDate: v.at.slice(0, 10), endDate: today, filters: `video==${v.id}`,
        metrics: "views,engagedViews,averageViewPercentage,averageViewDuration",
      });
      const row = ((res.data.rows ?? [])[0] ?? []) as number[];
      [views, engaged, pct, dur] = [Number(row[0] ?? 0), Number(row[1] ?? 0), Number(row[2] ?? 0), Number(row[3] ?? 0)];
    } catch {
      // 지표가 아직 없으면 0
    }
    const kind = cfg ? (cfg.own ? "실제·본인" : "실제·파트너스") : "자동";
    console.log(
      `${v.at.slice(5, 16).replace("T", " ")} ${kind.padEnd(7)} ${cfg ? `${cfg.number}번` : "   -"} 지금 조회 ${String(liveViews.get(v.id) ?? 0).padStart(5)} · (분석 반영 ${views}) · 유효 ${views ? Math.round((engaged / views) * 100) : 0}% · 끝까지 ${Math.round(pct)}% · 평균 ${Math.round(dur)}초 | ${v.title.slice(0, 50)} | ${v.id}${statusNote.get(v.id) ? ` | ⚠ ${statusNote.get(v.id)}` : ""}`
    );
  }
  const missing = cfgs.filter((c) => c.title && !vids.some((v) => v.title.startsWith(c.title!.slice(0, 12)) || c.title!.startsWith(v.title.slice(0, 12))));
  if (missing.length) console.log(`\n최근 ${DAYS}일 업로드에서 못 찾은 실제 영상 설정: ${missing.map((m) => m.number).join(", ")}`);
}
main().catch((e) => {
  console.error(e);
  process.exit(1);
});
