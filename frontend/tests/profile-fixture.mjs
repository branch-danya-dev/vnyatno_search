import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";

// Install coverage only in a local Compose fixture. The app always reads M13 payment periods.
export function grantReviewPeriod(owner) {
  assert.ok([8821, 8822, 8823, 8841].includes(owner));
  assert.ok(
    process.env.CI === "true" || process.env.COMPOSE_PROJECT_NAME === "vnyatno-profile-review",
  );
  const script = `
import os, sys, psycopg
assert os.environ.get("BOT_TOKEN") == "ci-profile-fixture"
uid=int(sys.argv[1])
assert uid in (8821,8822,8823,8841)
with psycopg.connect() as c:
    if c.execute("SELECT 1 FROM billing_periods WHERE owner_id=%s AND from_at<=now() AND until_at>now()",(uid,)).fetchone():
        sys.exit(0)
    version=c.execute("SELECT id FROM billing_versions WHERE plan='plus' ORDER BY created_at DESC LIMIT 1").fetchone()
    if not version:
        version=c.execute("INSERT INTO billing_versions(plan,price,terms,description,features) VALUES ('plus',1,'Test fixture','Disposable review',ARRAY[]::text[]) RETURNING id").fetchone()
    oid=c.execute("INSERT INTO billing_orders(owner_id,version_id,state) VALUES (%s,%s,'paid') RETURNING id",(uid,version[0])).fetchone()[0]
    c.execute("INSERT INTO billing_subscriptions(id,owner_id) VALUES (%s,%s)",(oid,uid))
    c.execute("INSERT INTO billing_payments(charge,order_id,amount,currency,paid_at,until_at,first_recurring,recurring) VALUES (%s,%s,1,'XTR',now(),now()+interval '29 days',true,true)",('profile-review-'+str(oid),oid))
`;
  execFileSync(
    "docker",
    ["compose", "exec", "-T", "backend", "python", "-c", script, String(owner)],
    { stdio: "pipe" },
  );
}
