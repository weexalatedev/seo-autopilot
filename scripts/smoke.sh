#!/usr/bin/env bash
# End-to-end smoke test against a running dev server (npm run dev on :8787).
# Uses demo mode (run the server with `npm run dev:demo` and DEMO_MODE=1 in .dev.vars): no WordPress site, no AI keys needed. Verifies the full loop:
# bootstrap → seed → dashboard → full run → steps → approvals → approve/publish → log.
set -euo pipefail
BASE="${BASE:-http://127.0.0.1:8787}"
TOKEN="${ADMIN_TOKEN:-local-dev-token}"
H=(-H "authorization: Bearer $TOKEN" -H 'content-type: application/json')
jqr() { node -e "let d='';process.stdin.on('data',c=>d+=c).on('end',()=>{const o=JSON.parse(d);console.log(eval('o'+process.argv[1]))})" "$1"; }

echo "→ health"
curl -sS "${H[@]}" "$BASE/api/health" | tee /dev/stderr | grep -q '"ok":true'

echo "→ bootstrap + seed demo"
curl -sS "${H[@]}" -X POST "$BASE/api/admin/bootstrap" -d '{"demo":true}' | grep -q '"ok":true'

echo "→ dashboard"
curl -sS "${H[@]}" "$BASE/api/dashboard" | tee /dev/stderr | grep -q '"clients":1'

CLIENT_ID=$(curl -sS "${H[@]}" "$BASE/api/clients" | jqr ".clients[0].id")
echo "→ client: $CLIENT_ID"
# Start from the default (approve first) so the script can run more than once.
curl -sS "${H[@]}" -X PUT "$BASE/api/clients/$CLIENT_ID/settings" -d '{"meta_mode":"approve"}' > /dev/null
curl -sS "${H[@]}" "$BASE/api/users" | node -e "let d='';process.stdin.on('data',c=>d+=c).on('end',()=>JSON.parse(d).users.filter(u=>u.email==='owner@smoke.test').forEach(u=>console.log(u.id)))" | while read -r U; do curl -sS "${H[@]}" -X DELETE "$BASE/api/users/$U" > /dev/null; done

echo "→ trigger full weekly run (audit → strategist → meta drafts)"
RUN_ID=$(curl -sS "${H[@]}" -X POST "$BASE/api/clients/$CLIENT_ID/runs" -d '{"type":"full"}' | jqr ".run_id")
echo "   run: $RUN_ID"

echo -n "→ waiting for run to finish"
for i in $(seq 1 60); do
  STATUS=$(curl -sS "${H[@]}" "$BASE/api/runs/$RUN_ID" | jqr ".run.status")
  echo -n "."
  case "$STATUS" in done|failed|paused) break;; esac
  sleep 2
done
echo " → $STATUS"
curl -sS "${H[@]}" "$BASE/api/runs/$RUN_ID" | node -e "let d='';process.stdin.on('data',c=>d+=c).on('end',()=>{const o=JSON.parse(d);console.log('   steps:',o.steps.map(s=>s.agent+':'+s.status).join(' → '))})"
[ "$STATUS" = "done" ] || { echo "✗ run did not finish cleanly"; exit 1; }

echo "→ pending approvals"
APPROVAL_ID=$(curl -sS "${H[@]}" "$BASE/api/clients/$CLIENT_ID/approvals?status=pending" | jqr ".approvals[0].id")
echo "   first approval: $APPROVAL_ID"

echo "→ approve + publish (the human-in-the-loop gate)"
curl -sS "${H[@]}" -X POST "$BASE/api/approvals/$APPROVAL_ID/approve" -d '{"approved_by":"smoke test"}' | tee /dev/stderr | grep -q '"status":"published"'

echo "→ agent log shows you approved it"
curl -sS "${H[@]}" "$BASE/api/clients/$CLIENT_ID/logs?limit=20" | grep -q 'you'

echo "→ reject the rest politely"
for AID in $(curl -sS "${H[@]}" "$BASE/api/clients/$CLIENT_ID/approvals?status=pending" | node -e "let d='';process.stdin.on('data',c=>d+=c).on('end',()=>{JSON.parse(d).approvals.forEach(a=>console.log(a.id))})"); do
  curl -sS "${H[@]}" -X POST "$BASE/api/approvals/$AID/reject" -d '{"reason":"smoke test"}' > /dev/null
done

echo "→ change log shows the published change, then undo it"
curl -sS "${H[@]}" "$BASE/api/clients/$CLIENT_ID/changes" | grep -q "$APPROVAL_ID"
curl -sS "${H[@]}" -X POST "$BASE/api/approvals/$APPROVAL_ID/revert" | grep -q '"ok":true'

echo "→ switch titles to auto-apply and run again"
curl -sS "${H[@]}" -X PUT "$BASE/api/clients/$CLIENT_ID/settings" -d '{"meta_mode":"auto","goal_monthly_clicks":500}' | grep -q '"meta_mode":"auto"'
RUN2=$(curl -sS "${H[@]}" -X POST "$BASE/api/clients/$CLIENT_ID/runs" -d '{"type":"full"}' | jqr ".run_id")
for i in $(seq 1 60); do
  S2=$(curl -sS "${H[@]}" "$BASE/api/runs/$RUN2" | jqr ".run.status"); case "$S2" in done|failed|paused) break;; esac; sleep 2
done
echo "   second run: $S2"
[ "$S2" = "done" ] || { echo "✗ auto run did not finish"; exit 1; }
curl -sS "${H[@]}" "$BASE/api/clients/$CLIENT_ID/changes" | grep -q '"applied_by":"auto-apply"'

echo "→ alerts, roundup and goals"
curl -sS "${H[@]}" -X POST "$BASE/api/alerts/check" | grep -q '"ok":true'
curl -sS "${H[@]}" "$BASE/api/alerts" | grep -q '"alerts"'
curl -sS "${H[@]}" -X POST "$BASE/api/clients/$CLIENT_ID/roundups" | grep -q '"ok":true'
curl -sS "${H[@]}" "$BASE/api/clients/$CLIENT_ID/goals" | grep -q '"target":500'

echo "→ client login sees only its portal"
TMP=$(curl -sS "${H[@]}" -X POST "$BASE/api/users" -d "{\"email\":\"owner@smoke.test\",\"role\":\"client_owner\",\"client_id\":\"$CLIENT_ID\"}" | jqr ".temp_password")
JAR=$(mktemp)
curl -sS -c "$JAR" -H 'content-type: application/json' -X POST "$BASE/api/auth/login" -d "{\"email\":\"owner@smoke.test\",\"password\":\"$TMP\"}" | grep -q '"ok":true'
# The session cookie is Secure, so curl won't send it back over plain http; pass it by hand.
CK=(-H "cookie: sp_session=$(grep sp_session "$JAR" | awk '{print $NF}')" -H "origin: $BASE" -H 'content-type: application/json')
rm -f "$JAR"
curl -sS "${CK[@]}" "$BASE/api/portal/changes" | grep -q 'password_change_required'
curl -sS "${CK[@]}" -X POST "$BASE/api/auth/password" -d "{\"current_password\":\"$TMP\",\"new_password\":\"smoke-test-password-1\"}" | grep -q '"ok":true'
curl -sS "${CK[@]}" "$BASE/api/portal/changes" | grep -q '"changes"'
CODE=$(curl -sS -o /dev/null -w '%{http_code}' "${CK[@]}" "$BASE/api/clients")
[ "$CODE" = "403" ] || { echo "✗ client login reached agency data ($CODE)"; exit 1; }

echo "✓ smoke test passed: approvals, undo, auto-apply, alerts, roundups, goals and client isolation all work."
