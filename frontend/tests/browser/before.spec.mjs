import { expect, test } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";

test("one look at everything before a crew leaves, on a phone too", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  let answer = null;
  await page.route("**/api/rovers/before", (route) =>
    answer ? route.fulfill({ json: answer }) : route.fallback(),
  );
  await page.goto("/dashboard");
  await page.getByRole("button", { name: "Before you leave" }).click();
  const shown = page.getByRole("dialog");
  await expect(shown.getByText("Look at this before you leave")).toBeVisible();
  await expect(shown.getByRole("listitem")).toHaveCount(3);
  await expect(shown.getByRole("link", { name: /^Open/ })).toHaveAttribute(
    "href",
    "/rovers",
  );
  await page.waitForFunction(() =>
    document.getAnimations().every((item) => item.playState !== "running"),
  );
  const { violations } = await new AxeBuilder({ page })
    .include('[role="dialog"]')
    .withTags(["wcag2a", "wcag2aa", "wcag21aa"])
    .analyze();
  expect(violations).toEqual([]);
  answer = {
    state: "ok",
    items: [
      { what: "rover", state: "ok", en: "rover1: FIX", ru: "rover1: FIX" },
    ],
  };
  await shown.getByRole("button", { name: "Check again" }).click();
  await expect(shown.getByText("Everything is ready")).toBeVisible();
  await expect(shown.getByRole("link")).toHaveCount(0);
  await shown.getByRole("button", { name: "Close" }).click();
  await expect(shown).toHaveCount(0);
});
