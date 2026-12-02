#!/usr/bin/env bash
# 실제 사용 영상 게시 대기열 (PC 에서 돈다). 2026-11-27 사장님 "터미널에서 클로드 켜면 자동으로 이어서".
# - 대기 영상: renders/real/wait-<번호>.mp4 (깃에 안 올라가는 자리, PC 가 꺼졌다 켜져도 남는다)
# - 오래된 파일부터 하나씩: 이 PC 에서 scripts/real-upload.ts 로 바로 게시(깃허브 서버 안 씀) → 성공하면 대기 파일 삭제
# - 결과는 renders/real/publish-log.txt 에 남긴다(다음 세션의 SessionStart 훅이 읽어 Claude 에게 보여 준다)
# - 실패하면(유튜브 한도 등) 거기서 멈춘다. 대기 파일은 남는다.
# - 하루(한국 날짜) 3편, 날마다 다른 시각(2026-11-30 사장님 "업로드 시간 매일 다르게 해서 3개씩, 영상은 미리미리 만들어 놓고"):
#   아침 07:00~09:30 · 점심 11:30~13:30 · 저녁 18:00~21:30 안에서 날짜로 정해지는 시각 3개(slots). 예약 작업이 20분마다 이 스크립트를 부르고,
#   지난 시각 수보다 오늘 올린 편수가 적을 때만 한 편 올리고 끝낸다(다음 편은 다음 번 실행에서).
#   지금 바로 올릴 때: REAL_NOW=1 bash scripts/real-publish-queue.sh (하루 상한 REAL_PER_DAY 기본 3 은 그대로 지킨다)
# 사용: bash scripts/real-publish-queue.sh [HHMM]   (HHMM = 이 UTC 시각 이후에 시작, 예: 0810 = 17:10 KST)
set -u
cd "$(dirname "$0")/.." || exit 1
REF=claude/coupang-partners-shortform-hinfcb
DIR=renders/real
LOG=$DIR/publish-log.txt
LOCK=$DIR/.queue.pid
NOT_BEFORE=${1:-}
PER_DAY=${REAL_PER_DAY:-3}

if [ -f "$LOCK" ] && kill -0 "$(cat "$LOCK")" 2>/dev/null; then echo "이미 대기열이 돌고 있음(pid $(cat "$LOCK"))"; exit 0; fi
echo $$ > "$LOCK"
trap 'rm -f "$LOCK"' EXIT

note() { echo "$(date -u +%Y-%m-%dT%H:%MZ) $*" | tee -a "$LOG"; }
hhmm() { echo $((10#$(date -u +%H%M))); }
kst_day() {  # 한국 날짜. 인자는 기록의 시각(2026-11-30T01:23Z), 없으면 지금
  local t=${1:-}; t=${t%Z}; t=${t/T/ }
  if [ -n "$t" ]; then date -u -d "$t UTC +9 hours" +%F; else date -u -d "+9 hours" +%F; fi
}
slots() {  # 오늘(한국 날짜)의 게시 시각 3개를 "분" 으로 (날짜가 같으면 늘 같은 값)
  local d h; d=$(kst_day)
  h=$(printf '%s' "$d-a" | cksum | cut -d' ' -f1); echo $((420 + h % 151))    # 07:00~09:30
  h=$(printf '%s' "$d-b" | cksum | cut -d' ' -f1); echo $((690 + h % 121))    # 11:30~13:30
  h=$(printf '%s' "$d-c" | cksum | cut -d' ' -f1); echo $((1080 + h % 211))   # 18:00~21:30
}
kst_min() { local t; t=$(date -u -d "+9 hours" +%H:%M); echo $((10#${t%:*} * 60 + 10#${t#*:})); }
fmt() { printf '%02d:%02d' $(($1 / 60)) $(($1 % 60)); }
due_now() {  # 지금까지 지난 게시 시각 수 (하루 상한까지만)
  local n=0 m now; now=$(kst_min)
  for m in $(slots); do [ "$now" -ge "$m" ] && n=$((n+1)); done
  [ "$n" -gt "$PER_DAY" ] && n=$PER_DAY
  echo $n
}
done_today() {  # 오늘(한국 날짜) "게시 완료" 줄 수
  local today n=0 ts; today=$(kst_day)
  [ -f "$LOG" ] || { echo 0; return; }
  while read -r ts _; do [ "$(kst_day "$ts")" = "$today" ] && n=$((n+1)); done < <(grep "게시 완료" "$LOG" | tail -20)
  echo $n
}

# 근사장 상품 목록 맞추기 - 하루(한국 날짜) 한 번(2026-12-02 사장님 "근사장과 이 프로젝트를 PC 안에서 자동으로 잇는다").
# 근사장 쪽 스크립트가 실패해도 게시는 그대로 간다(마지막으로 읽은 목록이나 ownProducts.ts 로). 실패한 날은 세 번까지만 다시 해 본다.
own_sync() {
  local stamp=$DIR/.own-sync-day today st fails=0 out
  today=$(kst_day); st=$(cat "$stamp" 2>/dev/null)
  case "$st" in "$today ok"|"$today fail3") return 0;; "$today fail"*) fails=${st##*fail};; esac
  out=$(timeout 180 npx tsx scripts/own-sync.ts 2>&1 | tail -3)
  echo "$out"
  if echo "$out" | grep -q "^OWN_SYNC ok"; then echo "$today ok" > "$stamp"; else echo "$today fail$((fails+1))" > "$stamp"; fi
  return 0
}
own_sync

if [ -n "$NOT_BEFORE" ]; then
  until [ "$(hhmm)" -ge $((10#$NOT_BEFORE)) ]; do sleep 120; done
fi

while :; do
  f=$(ls -tr $DIR/wait-*.mp4 2>/dev/null | head -1)
  [ -n "$f" ] || { echo "대기 영상 없음"; break; }
  d=$(done_today)
  if [ "$d" -ge "$PER_DAY" ]; then echo "오늘 게시 ${d}편 - 하루 ${PER_DAY}편을 채움. 남은 $(ls $DIR/wait-*.mp4 | wc -l)편은 내일"; break; fi
  if [ -z "${REAL_NOW:-}" ] && [ "$d" -ge "$(due_now)" ]; then
    echo "$(date -u -d '+9 hours' +%H:%M) 오늘 게시 ${d}편 · 오늘 시각 $(for m in $(slots); do fmt $m; printf ' '; done)· 대기 $(ls $DIR/wait-*.mp4 | wc -l)편 - 아직 다음 시각 전"; break
  fi
  n=$(basename "$f" .mp4); n=${n#wait-}
  case "$n" in ''|*[!0-9]*) note "$f: 번호를 못 읽음 - 건너뜀"; mv "$f" "$f.bad"; continue;; esac
  if [ "${REAL_VIA:-local}" = "github" ]; then
    # 예전 길(깃허브 서버에서 게시) - PC 게시가 막혔을 때만: REAL_VIA=github
    while [ "$(gh run list --workflow real-upload.yml -L 1 --json status -q '.[0].status')" != "completed" ]; do sleep 30; done
    b=$(git hash-object -w "$f") && t=$(printf '100644 blob %s\t%s.mp4\n' "$b" "$n" | git mktree) && c=$(git commit-tree "$t" -m "실제 영상 ${n}번 (게시 대기)") \
      && git push -q -f origin "$c:refs/heads/real-uploads" \
      && gh workflow run real-upload.yml --ref "$REF" -f number="$n" -f publish=yes >/dev/null \
      || { note "${n}번: 올리기 준비 실패 - 멈춤"; exit 1; }
    sleep 15
    id=$(gh run list --workflow real-upload.yml -L 1 --json databaseId -q '.[0].databaseId')
    gh run watch "$id" --exit-status >/dev/null 2>&1; rc=$?
    links=$(gh run view "$id" --log 2>/dev/null | grep -E "유튜브: |인스타: " | sed 's/^.*Z //' | tr '\n' ' ')
  else
    # 이 PC 에서 바로 게시(2026-12-01 사장님 "깃허브 말고 이 PC 로 작업이 돌아가도록") - 깃허브 서버를 쓰지 않는다
    out=$(REAL_PUBLISH=yes npx tsx scripts/real-upload.ts "$n" "$f" 2>&1); rc=$?
    id=local
    echo "$out" | tail -25
    links=$(echo "$out" | grep -E "유튜브: |인스타: " | tr '\n' ' ')
    if [ $rc -eq 3 ]; then
      # 유튜브는 PC 에서 올라갔고 인스타 설정이 PC 에 없다 → 인스타만 서버에서 이어 올린다(설정이 PC 에 생기면 이 길은 안 탄다)
      yt=$(echo "$out" | grep -E "^유튜브: " | head -1)
      while [ "$(gh run list --workflow real-upload.yml -L 1 --json status -q '.[0].status')" != "completed" ]; do sleep 30; done
      b=$(git hash-object -w "$f") && t=$(printf '100644 blob %s\t%s.mp4\n' "$b" "$n" | git mktree) && c=$(git commit-tree "$t" -m "실제 영상 ${n}번 (인스타 게시 대기)") \
        && git push -q -f origin "$c:refs/heads/real-uploads" \
        && gh workflow run real-upload.yml --ref "$REF" -f number="$n" -f publish=yes -f only=instagram >/dev/null \
        || { mv "$f" "$DIR/failed-${n}.mp4"; note "${n}번: $yt · 인스타 서버 게시 준비 실패 - failed-${n}.mp4 (유튜브는 올라감, 인스타만 다시)"; exit 1; }
      sleep 15
      id=$(gh run list --workflow real-upload.yml -L 1 --json databaseId -q '.[0].databaseId')
      gh run watch "$id" --exit-status >/dev/null 2>&1; rc=$?
      links="$yt $(gh run view "$id" --log 2>/dev/null | grep -E "인스타: " | sed 's/^.*Z //' | tr '\n' ' ')"
    fi
  fi
  if [ $rc -eq 0 ]; then
    note "${n}번: 게시 완료 $links"
    rm -f "$f"
    [ -z "${REAL_NOW:-}" ] && break   # 한 번 실행에 한 편 - 다음 편은 다음 시각에
  else
    # 실패한 영상은 대기에서 뺀다(20분 뒤 같은 영상을 또 올려 한쪽에 두 번 올라가는 일을 막는다). 확인 뒤 이름을 wait-번호.mp4 로 되돌리면 다시 시도.
    mv "$f" "$DIR/failed-${n}.mp4"
    note "${n}번: 게시 실패($id) $links - failed-${n}.mp4 로 빼 둠. 한쪽만 올라갔는지 확인할 것"
    exit 1
  fi
  sleep 60
done
