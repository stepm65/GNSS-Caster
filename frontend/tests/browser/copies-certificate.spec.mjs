import { test, expect } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { fixture } from "../fixtures.mjs";

const axe = async (page) => {
  // A colour that is still changing is not the colour people read.
  await page.evaluate(async () => {
    await new Promise((done) => requestAnimationFrame(() => setTimeout(done)));
    await Promise.allSettled(
      document
        .getAnimations()
        .filter((a) => a.effect.getTiming().iterations !== Infinity)
        .map((a) => a.finished),
    );
  });
  expect(
    (
      await new AxeBuilder({ page })
        .withTags(["wcag2a", "wcag2aa", "wcag21aa"])
        .analyze()
    ).violations,
  ).toEqual([]);
};

test("the archive name reaches delete, download and send outside", async ({
  page,
}) => {
  const bodies = [];
  await page.route("**/api/system/backups/delete", (route) => {
    bodies.push(route.request().postDataJSON());
    return route.fulfill({ json: { message: "Deleted backups: 2" } });
  });
  await page.route("**/api/system/backups/remote/upload", (route) => {
    bodies.push(route.request().postDataJSON());
    return route.fulfill({ status: 202, json: {} });
  });
  await page.goto("/backups");
  const plain = "backup_20261013_120000.tar.gz",
    sealed = "backup_20261012_020000.tar.gz.enc";
  const row = page.getByRole("row", { name: new RegExp(plain) });
  await expect(row.getByRole("link", { name: "Download" })).toHaveAttribute(
    "href",
    `/api/system/backups/download/${plain}`,
  );
  await expect(row.getByRole("button", { name: "Send outside" })).toHaveCount(
    0,
  );
  await row.getByRole("button", { name: "Delete" }).click();
  await expect(page.getByRole("dialog")).toContainText(plain);
  await page.getByRole("button", { name: "Confirm" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await page.getByRole("checkbox", { name: `Select ${plain}` }).check();
  await page.getByRole("checkbox", { name: `Select ${sealed}` }).check();
  await page.getByRole("button", { name: "Delete selected (2)" }).click();
  await expect(page.getByRole("dialog")).toContainText(sealed);
  await page.getByRole("button", { name: "Confirm" }).click();
  await expect(page.getByText("Deleted backups: 2")).toBeVisible();
  await page.getByRole("button", { name: "Send outside" }).click();
  await expect.poll(() => bodies.length).toBe(3);
  expect(bodies).toEqual([
    { filenames: [plain] },
    { filenames: [plain, sealed] },
    { filename: sealed },
  ]);
  await expect(
    page.getByRole("button", { name: "Send outside" }),
  ).toBeEnabled();
  await axe(page);
});

test("outside storage is set up from the backup policy", async ({ page }) => {
  let saved;
  const empty = {
    config: null,
    encryption_ready: true,
    task: { status: "idle" },
    public_key: "",
    state: {},
  };
  await page.route("**/api/system/backups/remote", (route) => {
    if (route.request().method() === "GET")
      return route.fulfill({ json: empty });
    saved = route.request().postDataJSON();
    return route.fulfill({
      status: 400,
      json: { error: "The storage answered with code 403 (AccessDenied)" },
    });
  });
  await page.route("**/api/system/backups/remote/key", (route) =>
    route.fulfill({
      json: { public_key: "ssh-ed25519 AAAAexample gnss-caster-backup" },
    }),
  );
  await page.goto("/system_configuration");
  await page.getByRole("tab", { name: "Backup policy" }).click();
  await page.getByLabel(/^Address/).fill("https://s3.example.com");
  await page.getByLabel(/^Bucket/).fill("copies");
  await page.getByLabel(/^Access key/).fill("KEY");
  await page.getByLabel(/^Secret key/).fill("SECRET");
  await page.getByRole("button", { name: "Test and turn on" }).click();
  await expect(page.getByText(/code 403/)).toBeVisible();
  expect(saved).toMatchObject({
    type: "s3",
    endpoint: "https://s3.example.com",
    bucket: "copies",
    secret_key: "SECRET",
    keep: 30,
  });
  await page.getByRole("button", { name: "SFTP" }).click();
  await expect(
    page.getByRole("button", { name: "Test and turn on" }),
  ).toBeDisabled();
  await page.getByRole("button", { name: "Create the caster's key" }).click();
  await expect(page.getByText(/ssh-ed25519 AAAA/)).toBeVisible();
  await axe(page);
});

test("without encryption outside storage explains what to do first", async ({
  page,
}) => {
  await page.route("**/api/system/backups/remote", (route) =>
    route.fulfill({
      json: {
        config: null,
        encryption_ready: false,
        task: { status: "idle" },
        public_key: "",
        state: {},
      },
    }),
  );
  await page.goto("/system_configuration");
  await page.getByRole("tab", { name: "Backup policy" }).click();
  await expect(page.getByText(/First turn on encryption/)).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Test and turn on" }),
  ).toBeDisabled();
});

test("a certificate request shows its steps until it is installed", async ({
  page,
}) => {
  const started = Math.floor(Date.now() / 1000);
  let sent,
    polls = 0;
  await page.route("**/api/system/certificate", (route) => {
    if (route.request().method() === "POST") {
      sent = route.request().postDataJSON();
      return route.fulfill({ status: 202, json: { requested_at: started } });
    }
    const data = fixture("/api/system/certificate");
    if (sent) {
      polls += 1;
      const common = {
        action: "issue",
        domain: "caster.example.com",
        started_at: started,
      };
      if (polls > 1)
        data.state =
          polls === 2
            ? { ...common, status: "running", step: "spread", message: "" }
            : {
                ...common,
                status: "succeeded",
                step: "done",
                message: "The certificate is installed",
              };
    }
    return route.fulfill({ json: data });
  });
  await page.goto("/system_configuration");
  await page.getByRole("tab", { name: "Certificates" }).click();
  await expect(page.getByText("Browsers do not trust it")).toBeVisible();
  await expect(page.getByText(/open as 192.0.2.6/)).toBeVisible();
  await axe(page);
  await page.getByRole("button", { name: "Get the certificate" }).click();
  await page.getByRole("button", { name: "Confirm" }).click();
  // The result of the previous request must not pass for the new one.
  await expect(
    page.getByRole("button", { name: "Get the certificate" }),
  ).toBeDisabled();
  await expect(page.getByText("The certificate is installed")).toBeVisible({
    timeout: 15000,
  });
  expect(sent).toMatchObject({
    action: "issue",
    domain: "caster.example.com",
    zone: "example.com",
  });
  expect(sent.secrets_set).toBeUndefined();
});

test("receiver console switches between RAW, NMEA, replies and RTCM", async ({
  page,
}) => {
  await page.addInitScript(() => {
    window.EventSource = class extends EventTarget {
      constructor() {
        super();
        setTimeout(() => {
          const send = (type, data) =>
            type === "message"
              ? this.onmessage({ data, lastEventId: "1766640000000" })
              : this.dispatchEvent(
                  new MessageEvent(type, {
                    data,
                    lastEventId: "1766640000000",
                  }),
                );
          send("message", "}q$GNGGA,120000.00,5501.68,N,08255.27,E,7*5A");
          send("message", "$GNRMC,120000.00,A,5501.68,N*11");
          send("message", "$command,MODE BASE,response: OK*04");
          send("rtcm", "1077 214");
          send("rtcm", "1005 25");
        }, 50);
      }
      close() {}
    };
  });
  await page.goto("/base_stations/1");
  await page.getByRole("tab", { name: "Receiver console" }).click();
  await page.getByRole("button", { name: "Start" }).click();
  const output = page.getByRole("region", { name: "Receiver output" });
  await expect(output).toContainText("}q$GNGGA");
  await expect(output).toContainText("response: OK");
  await expect(output).not.toContainText("1077");
  await page.getByRole("button", { name: "NMEA", exact: true }).click();
  await expect(output).not.toContainText("}q");
  await expect(output).not.toContainText("response: OK");
  await page.getByRole("button", { name: "RMC · 1" }).click();
  await expect(output).not.toContainText("GGA");
  await page.getByRole("button", { name: "Receiver replies" }).click();
  await expect(output).toHaveText("$command,MODE BASE,response: OK*04");
  await page.getByRole("button", { name: "RTCM corrections" }).click();
  await expect(output).toContainText("GPS MSM7");
  await page.getByLabel("Only lines containing").fill("/^1005/");
  await expect(output).not.toContainText("MSM7");
  await expect(output).toContainText("Base position");
  await axe(page);
});

test("the port 80 method explains the temporary forwarding", async ({
  page,
}) => {
  await page.route("**/api/system/tls", (route) => {
    const data = fixture("/api/system/tls");
    data.tls_mode = "letsencrypt";
    data.cert_path = "/etc/gnss-caster/tls/fullchain.pem";
    data.certificate_info.days_remaining = 20;
    return route.fulfill({ json: data });
  });
  await page.route("**/api/system/certificate", (route) => {
    const data = fixture("/api/system/certificate");
    data.config = {
      domain: "caster.example.com",
      method: "http",
      email: "",
      secrets_set: [],
    };
    return route.fulfill({ json: data });
  });
  await page.goto("/system_configuration");
  await page.getByRole("tab", { name: "Certificates" }).click();
  await expect(page.getByText(/forward external port 80/)).toBeVisible();
  await expect(page.getByText(/Time to renew: open port 80/)).toBeVisible();
  await expect(page.getByLabel(/DNS server address/)).toHaveCount(0);
  await axe(page);
});

test("photos of points go outside and come back", async ({ page }) => {
  const sent = [];
  await page.route("**/api/system/backups/remote/photos", (route) => {
    sent.push(route.request().postDataJSON());
    return route.fulfill({ status: 202, json: {} });
  });
  await page.goto("/backups");
  await expect(
    page.getByText("On the caster: 12, not sent yet: 3"),
  ).toBeVisible();
  await page.getByRole("button", { name: "Send new photos" }).click();
  await expect.poll(() => sent.length).toBe(1);
  await page
    .getByRole("button", { name: "Bring photos back to the caster" })
    .click();
  await expect
    .poll(() => sent)
    .toEqual([{ action: "send" }, { action: "return" }]);
  await page.getByLabel("Old passphrase, if it was changed").fill("before");
  await page
    .getByRole("button", { name: "Bring photos back to the caster" })
    .click();
  await expect
    .poll(() => sent[2])
    .toEqual({ action: "return", passphrase: "before" });
});

test("the cabinet tells what the return of photos has brought", async ({
  page,
}) => {
  const remote = structuredClone(fixture("/api/system/backups/remote"));
  remote.photos.result = {
    added: 5,
    kept: 2,
    lost: 1,
    closed: ["a"],
    damaged: ["photos_b.enc"],
  };
  await page.route("**/api/system/backups/remote", (route) =>
    route.fulfill({ json: remote }),
  );
  await page.goto("/backups");
  await expect(
    page.getByText("Photos brought back: 5, were here already: 2."),
  ).toBeVisible();
  await expect(
    page.getByText(/without a point on this caster: 1/),
  ).toBeVisible();
  await expect(page.getByText(/Files that did not open: 1/)).toBeVisible();
  await expect(page.getByText("Damaged files: photos_b.enc")).toBeVisible();
});
