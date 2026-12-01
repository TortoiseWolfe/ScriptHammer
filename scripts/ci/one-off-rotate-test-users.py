#!/usr/bin/env python3
"""ONE-OFF (TortoiseWolfe/ScriptHammer#1550): find hosted test users whose password is a value that once
sat in this repository's history, and replace it. Deleted again after its run.

Prints only: the project ref, counts, and per user a number, an email DOMAIN and a verdict. Never a password,
never an email local part. Every candidate and every new password is masked before it can reach a log.

Env: SUPABASE_ACCESS_TOKEN, SUPABASE_SERVICE_ROLE_KEY, EXPECT_REF, ROTATE ('true' to change passwords),
     INCLUDE_CI_USERS ('true' to also rotate users that hold a current CI secret value),
     CI_SECRET_PRIMARY / _SECONDARY / _TERTIARY (the current repository secret values; they are sent to the database as SQL literals over TLS and masked in the log).
"""
import base64
import json
import os
import re
import secrets
import subprocess
import sys
import urllib.error
import urllib.request

REF = os.environ["EXPECT_REF"]
TOKEN = os.environ["SUPABASE_ACCESS_TOKEN"]
SERVICE = os.environ["SUPABASE_SERVICE_ROLE_KEY"]
ROTATE = os.environ.get("ROTATE") == "true"
INCLUDE_CI = os.environ.get("INCLUDE_CI_USERS") == "true"
TEST_DOMAINS = ("example.com", "example.test", "demo.test")


def mask(v):
    print(f"::add-mask::{v}", flush=True)


def call(method, url, headers, body=None):
    data = json.dumps(body).encode() if body is not None else None
    req = urllib.request.Request(url, data=data, method=method, headers={**headers, "Content-Type": "application/json"})
    try:
        with urllib.request.urlopen(req, timeout=300) as r:
            raw = r.read()
            return r.status, (json.loads(raw) if raw else None)
    except urllib.error.HTTPError as e:
        return e.code, None


for k in ("SUPABASE_ACCESS_TOKEN", "SUPABASE_SERVICE_ROLE_KEY"):
    mask(os.environ[k])
for k in ("CI_SECRET_PRIMARY", "CI_SECRET_SECONDARY", "CI_SECRET_TERTIARY"):
    if os.environ.get(k):
        mask(os.environ[k])

# 1. Which project does the service key belong to? Print the ref only.
parts = SERVICE.split(".")
shape = "empty" if not SERVICE else ("jwt" if len(parts) == 3 else "not a jwt (new-format or other key)")
print(f"service key shape: {shape}, length {len(SERVICE)}")
key_ref = None
if len(parts) == 3:
    try:
        payload = parts[1]
        claims = json.loads(base64.urlsafe_b64decode(payload + "=" * (-len(payload) % 4)))
        key_ref = claims.get("ref")
    except ValueError:
        key_ref = None
    print(f"service key belongs to project ref: {key_ref}")
status, _ = call("GET", f"https://api.supabase.com/v1/projects/{REF}", {"Authorization": f"Bearer {TOKEN}"})
print(f"management token can read project {REF}: HTTP {status}")
# Whatever its shape, the key must be accepted by THIS project's admin API (a key from another project is refused).
key_status, _ = call("GET", f"https://{REF}.supabase.co/auth/v1/admin/users?per_page=1",
                     {"apikey": SERVICE, "Authorization": f"Bearer {SERVICE}"})
print(f"service key accepted by project {REF} admin API: HTTP {key_status}")
if (key_ref is not None and key_ref != REF) or status != 200 or key_status != 200:
    print("project ref mismatch, or the token or the service key cannot reach the project; stopping")
    sys.exit(1)


def sql(q):
    s, rows = call("POST", f"https://api.supabase.com/v1/projects/{REF}/database/query", {"Authorization": f"Bearer {TOKEN}"}, {"query": q})
    if s not in (200, 201) or rows is None:
        print(f"database query failed: HTTP {s}")
        sys.exit(1)
    return rows


# 2. Candidates: every password-looking assignment (quoted, backtick, unquoted, crypt seed) ever added on any branch of this repository's history.
NAME = r"(?:TEST_USER[A-Z_]*PASSWORD|[A-Z_]*ADMIN[A-Z_]*PASSWORD|SEED_[A-Z_]*PASSWORD|[A-Za-z_]*[Pp]assword|[A-Z_]*PASSWORD)"
FORMS = (
    # quoted with ', " or a backtick (also after || and ??)
    # (the name itself may be quoted too: "password": "value")
    re.compile(NAME + r"""['"`]?\s*(?:\|\||\?\?|=|:)\s*['"`]([^'"`\s${}]{8,})['"`]"""),
    # unquoted NAME=value / NAME: value, value runs to whitespace or a comment
    re.compile(NAME + r"""['"`]?\s*[=:]\s*([^\s#'"`${}]{8,})"""),
    # a value passed as the argument after the field name: fill('[name="password"]', 'value')
    re.compile(NAME + r"""[^\n,]{0,6}['"`]\s*,\s*['"`]([^'"`\s${}]{8,})['"`]"""),
    # the migration seed: crypt('value', gen_salt('bf'))
    re.compile(r"""crypt\(\s*'([^'$\s]{8,})'\s*,\s*gen_salt"""),
)
out = subprocess.run(
    ["git", "log", "--all", "-p", "-G", r"[Pp]assword|PASSWORD", "--format=", "--", "."],
    capture_output=True, text=True, errors="replace", check=True,
).stdout
cands = set()
for line in out.splitlines():
    if line.startswith("+"):
        for form in FORMS:
            for m in form.finditer(line):
                v = m.group(1)
                if len(v) >= 8 and not v.startswith(("process", "env", "your", "Your", "<", "test-password-from")):
                    cands.add(v)
cands = sorted(c for c in cands if "$q$" not in c and "\x00" not in c)
for c in cands:
    mask(c)
print(f"candidate values collected from history: {len(cands)}")


def values(items):
    return ",".join(f"($q${v}$q$)" for v in items)


total = sql("select count(*) as n from auth.users")[0]["n"]
print(f"users in the project: {total}")

# 3. Which users hold one of them (compared by bcrypt hash inside the database).
BATCH = 40  # bcrypt costs ~50-100 ms per user and candidate pair; keep each query well inside the timeout


def find_matches():
    found = {}
    for start in range(0, len(cands), BATCH):
        q = (
            "select u.id::text as id, split_part(u.email,'@',2) as dom, lower(split_part(u.email,'@',2)) = any(array["
            + ",".join(f"'{d}'" for d in TEST_DOMAINS)
            + "]) as is_test from auth.users u join (values " + values(cands[start:start + BATCH])
            + ") v(pw) on u.encrypted_password = extensions.crypt(v.pw, u.encrypted_password)"
            + " where u.encrypted_password like '$2%' group by u.id, u.email order by u.id"
        )
        for r in sql(q):
            found[r["id"]] = r
    return [found[k] for k in sorted(found)]


matched = find_matches()

# 4. Which of those hold a CURRENT repository secret value (rotating them would break the hosted lane).
slots = [(n, os.environ.get(f"CI_SECRET_{n}")) for n in ("PRIMARY", "SECONDARY", "TERTIARY")]
slots = [(n, v) for n, v in slots if v]
ci_ids = {}
if slots:  # always run: it is also the positive control for the comparison above
    q = (
        "select u.id::text as id, v.slot from auth.users u join (values "
        + ",".join(f"($q${v}$q$,'{n}')" for n, v in slots)
        + ") v(pw, slot) on u.encrypted_password = extensions.crypt(v.pw, u.encrypted_password)"
        + " where u.encrypted_password like '$2%'"
    )
    for r in sql(q):
        ci_ids.setdefault(r["id"], []).append(r["slot"])
print(f"control: CI secret slots set: {len(slots)}; users whose password equals a current CI secret value: {len(ci_ids)} "
      f"(slots: {','.join(sorted({s for v in ci_ids.values() for s in v})) or 'none'})")

print(f"users holding a value from history: {len(matched)}")
failed = 0
attempted = set()
for i, r in enumerate(matched, 1):
    slot = ci_ids.get(r["id"])
    note = f", holds the current CI secret value ({'/'.join(slot)})" if slot else ""
    verdict = f"matched{note}"
    if ROTATE:
        if not r["is_test"]:
            verdict += "; NOT rotated (not a test account)"
        elif slot and not INCLUDE_CI:
            verdict += "; NOT rotated (the hosted lane signs in with it)"
        else:
            new = secrets.token_urlsafe(48) + "Aa1!"
            mask(new)
            s, _ = call("PUT", f"https://{REF}.supabase.co/auth/v1/admin/users/{r['id']}",
                        {"apikey": SERVICE, "Authorization": f"Bearer {SERVICE}"}, {"password": new})
            verdict += "; rotated" if s == 200 else f"; rotation FAILED (HTTP {s})"
            failed += 0 if s == 200 else 1
            attempted.add(r["id"])
    print(f"user {i} (@{r['dom']}): {verdict}")

if ROTATE and matched and cands:
    # Proof that the old values are refused now: the same comparison must find nobody who was rotated.
    again = {r["id"] for r in find_matches()}
    for i, r in enumerate(matched, 1):
        if r["id"] not in attempted:
            print(f"user {i}: not rotated on purpose, old value still accepted (needs a manual decision)")
        elif r["id"] not in again:
            print(f"user {i}: old value no longer accepted: yes")
        else:
            print(f"user {i}: old value no longer accepted: NO")
            failed += 1
elif not matched:
    print("no match for any user")
if not ROTATE:
    print("dry run: nothing was changed")
sys.exit(1 if failed else 0)
