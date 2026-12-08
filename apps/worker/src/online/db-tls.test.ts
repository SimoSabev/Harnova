import { X509Certificate } from "node:crypto";
import { describe, expect, it } from "vitest";
import { SUPABASE_ROOT_CAS, pgConnection } from "./db-tls.js";

// D-1048: Supabase's database and pooler certificates chain to Supabase's own root CA, which Node does not trust, and
// pg 8 reads sslmode=require as verify-full; so the connection failed before auth (SELF_SIGNED_CERT_IN_CHAIN).

// the intermediate the pooler sent on 7.12.2026 (aws-1-eu-central-1.pooler.supabase.com:6543); public, not a secret
const SUPABASE_INTERMEDIATE_2021 = `-----BEGIN CERTIFICATE-----
MIIDzzCCAregAwIBAgIUBhalAwMQ7BA1NH7td4msPPwxHzowDQYJKoZIhvcNAQEL
BQAwazELMAkGA1UEBhMCVVMxEDAOBgNVBAgMB0RlbHdhcmUxEzARBgNVBAcMCk5l
dyBDYXN0bGUxFTATBgNVBAoMDFN1cGFiYXNlIEluYzEeMBwGA1UEAwwVU3VwYWJh
c2UgUm9vdCAyMDIxIENBMB4XDTIzMTAyNDA3NTM0NVoXDTMzMTAyMTA3NTM0NVow
czELMAkGA1UEBhMCVVMxEDAOBgNVBAgMB0RlbHdhcmUxEzARBgNVBAcMCk5ldyBD
YXN0bGUxFTATBgNVBAoMDFN1cGFiYXNlIEluYzEmMCQGA1UEAwwdU3VwYWJhc2Ug
SW50ZXJtZWRpYXRlIDIwMjEgQ0EwggEiMA0GCSqGSIb3DQEBAQUAA4IBDwAwggEK
AoIBAQDOAMhXirH+EGIn8GaDp8T53rEogf7kM8OKW2uQ5yU/wxPa+w8BXgTzWy3W
JDAUhZE78oUtAd9kk5zKPrLXoT3W61PPnOc/9dceL5gB7/78m7EKCySziAA2c8vR
fnYPfznedDXi2lryttSYmMf2qbZDErAxwJDUm6cyq+HLAfb2qUH28u6jP8I9GDtG
PkQnjqtiRXEKjbTc/ntqCQrhtFK02mHkMSju7nEpkNYryunv5n/c9mrRY9/8GwmP
3uSZz3CQ8yQ/E0f8T9gCca2TcKuTQmW2pQqtHv1MuZ3jfJE5Nr9+Fap5kdzDJtdf
BdKofVNZlnYIru5yhUZywY3xYFfHAgMBAAGjYzBhMA8GA1UdEwEB/wQFMAMBAf8w
DgYDVR0PAQH/BAQDAgEGMB0GA1UdDgQWBBQVoFMuvXJ9Yv+QJr6/GJX0Z0VA+jAf
BgNVHSMEGDAWgBSo17l2N9gs7ZISJp4OMiTVLWlGLDANBgkqhkiG9w0BAQsFAAOC
AQEAcjxkXf4FIEbJEBmMAuh313ua6btovY0apR+gP8NfLZmjUh0q9Oc7TmMVRtuW
JIL9jlEMqw0Y4PP3+//pSvMiaxqaGhmXsgrd3w1B5vQnaASuerra3UhFX9CJnpMd
jGxaXipY8zJa602lEwzD24wrKriRRqOhX2NRLHeQuTkQiQgFTnDx1pJhqZ78hnKX
ccaawiv1PA2Tl253LdQaYv6VcJ5mh1jobznRBkfHen2kDgt17YKJW3ttLzaCMiLu
5iqgXEf0E58pLZE5e2jutI7oEHFH7KTAPG5Xguoyond/HSq4bTK31lVva3S7Du87
cCQq7WEcSzy2kH6DWMkWoF0zbg==
-----END CERTIFICATE-----`;

const pooler = "postgresql://mandat_web.abcdefghijklmnopqrst:pw-not-real@aws-1-eu-central-1.pooler.supabase.com:6543/postgres";

describe("pgConnection (D-1048)", () => {
  it("bundles Supabase's two published roots (their CLI's prod-ca-2021 and prod-ca-2025)", () => {
    const prints = SUPABASE_ROOT_CAS.map((pem) => new X509Certificate(pem).fingerprint256);
    expect(prints).toEqual([
      "80:70:25:AD:50:D4:ED:21:9D:2C:9C:7D:29:9C:00:4F:82:4E:B0:0C:F7:F6:5A:FE:F6:07:D0:7B:72:E6:CA:FA",
      "5F:9B:77:95:1A:7A:A1:30:3F:9B:58:EE:A9:BF:A8:9E:35:8C:FD:C1:5F:97:86:FF:10:D4:93:0A:72:2C:9A:E2",
    ]);
  });

  it("the 2021 root signs the intermediate the pooler sends", () => {
    const root = new X509Certificate(SUPABASE_ROOT_CAS[0] ?? "");
    expect(new X509Certificate(SUPABASE_INTERMEDIATE_2021).verify(root.publicKey)).toBe(true);
  });

  it("a Supabase address keeps full checking, against Supabase's roots, with sslmode out of the URL", () => {
    for (const url of [`${pooler}?sslmode=require`, pooler, `${pooler}?sslmode=verify-full`, "postgresql://u:p@db.abcdefghijklmnopqrst.supabase.co:5432/postgres?sslmode=require"]) {
      const c = pgConnection(url);
      expect(c.ssl).toEqual({ ca: SUPABASE_ROOT_CAS.join(""), rejectUnauthorized: true });
      expect(new URL(c.connectionString).searchParams.has("sslmode")).toBe(false); // pg would replace the ssl object
    }
  });

  it("keeps the rest of the address as it was (user, password, host, port, database, other parameters)", () => {
    const c = pgConnection(`${pooler}?sslmode=require&application_name=harnova`);
    const u = new URL(c.connectionString);
    expect([u.username, u.password, u.host, u.pathname, u.searchParams.get("application_name")]).toEqual(["mandat_web.abcdefghijklmnopqrst", "pw-not-real", "aws-1-eu-central-1.pooler.supabase.com:6543", "/postgres", "harnova"]);
  });

  it("leaves other databases and an explicit sslmode=disable alone", () => {
    for (const url of ["postgresql://postgres:postgres@127.0.0.1:54322/postgres", "postgresql://mandat_web:x@db:5432/mandat?sslmode=require", `${pooler}?sslmode=disable`]) {
      expect(pgConnection(url)).toEqual({ connectionString: url });
    }
  });

  it("a look-alike host is not Supabase", () => {
    expect(pgConnection("postgresql://u:p@pooler.supabase.com.evil.example:6543/postgres?sslmode=require").ssl).toBeUndefined();
  });
});
