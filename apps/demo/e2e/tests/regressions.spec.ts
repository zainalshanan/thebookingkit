import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { test, expect, type Browser, type Page } from "@playwright/test";
import * as core from "@thebookingkit/core";
import * as db from "@thebookingkit/db";
import * as server from "@thebookingkit/server";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../..");

/** Open the booking flow on the given service and pick the nth open day. */
async function openDay(page: Page, service: string, nth = 1) {
  const booking = page.locator("#booking");
  await booking.locator(".service-card", { hasText: service }).first().click();
  await booking.getByRole("button", { name: "›" }).or(booking.getByLabel("Next month")).first().click();
  await booking.locator(".day-cell:not(.empty):not([disabled])").nth(nth).click();
  await expect(booking.locator(".slot-btn").first()).toBeVisible({ timeout: 15_000 });
}

async function fillDetails(page: Page, name: string, email: string) {
  const booking = page.locator("#booking");
  await booking.getByPlaceholder("Your full name").fill(name);
  await booking.getByPlaceholder("you@example.com").fill(email);
  await booking.getByRole("button", { name: "Review Booking" }).click();
}

async function book(page: Page, name: string, email: string) {
  await openDay(page, "Classic Haircut");
  await page.locator("#booking .slot-btn").first().click();
  await fillDetails(page, name, email);
  await page.locator("#booking").getByRole("button", { name: "Confirm Booking" }).click();
  await expect(page.locator("#booking")).toContainText("Booking Confirmed!");
}

/** Rewrite the arguments of the next server action whose body matches. */
async function tamper(page: Page, match: string, edit: (body: string) => string) {
  await page.route("**/*", async (route) => {
    const body = route.request().postData();
    if (route.request().method() !== "POST" || !body?.includes(match)) return route.fallback();
    await route.continue({ postData: edit(body) });
  });
}

async function newVisitor(browser: Browser, options = {}) {
  const context = await browser.newContext({ timezoneId: "America/New_York", ...options });
  return { context, page: await context.newPage() };
}

test.describe("Booking safety", () => {
  test("one visitor never sees another visitor's contact details", async ({ browser, baseURL }) => {
    test.skip(!!process.env.DATABASE_URL, "With a database, everyone shares one shop");
    const email = `private-${Date.now()}@example.com`;
    const a = await newVisitor(browser, { baseURL });
    await a.page.goto("/");
    await book(a.page, "Private Person", email);

    // The visitor who booked manages it in the admin view
    await a.page.getByRole("button", { name: "Admin", exact: true }).click();
    await expect(a.page.locator(".bookings-table")).toContainText(email);

    const b = await newVisitor(browser, { baseURL });
    await b.page.goto("/");
    await b.page.getByRole("button", { name: "Admin", exact: true }).click();
    await expect(b.page.locator(".bookings-table")).toContainText("alex@example.com");
    await expect(b.page.locator(".bookings-table")).not.toContainText(email);
    await a.context.close();
    await b.context.close();
  });

  test("a booked slot is no longer offered, and is offered again once cancelled", async ({ page }) => {
    await page.goto("/");
    await openDay(page, "Classic Haircut", 2);
    const booking = page.locator("#booking");
    const taken = (await booking.locator(".slot-btn").first().textContent())!;
    await booking.locator(".slot-btn").first().click();
    await fillDetails(page, "Kim Doe", "kim@example.com");
    await booking.getByRole("button", { name: "Confirm Booking" }).click();
    await booking.getByRole("button", { name: "Book Another Appointment" }).click();

    await openDay(page, "Classic Haircut", 2);
    await expect(booking.getByRole("button", { name: taken, exact: true })).toHaveCount(0);

    await page.getByRole("button", { name: "Admin", exact: true }).click();
    const row = page.locator(".bookings-table tr", { hasText: "kim@example.com" });
    await row.getByRole("button", { name: "Cancel" }).click();
    await expect(row).toContainText(/cancelled/i);

    await page.getByRole("button", { name: "Customer", exact: true }).click();
    await openDay(page, "Classic Haircut", 2);
    await expect(booking.getByRole("button", { name: taken, exact: true })).toHaveCount(1);
  });

  test("the server rejects times it never offered", async ({ page }) => {
    // Move the submitted start from the hour to 7 minutes past, and from the future into the past
    for (const [label, edit] of [
      ["off-grid", (iso: string) => iso.replace(/T(\d\d):\d\d/, "T$1:07")],
      ["past", (iso: string) => iso.replace(/^\d{4}/, (y) => String(Number(y) - 1))],
    ] as const) {
      await page.goto("/");
      await openDay(page, "Classic Haircut", 3);
      await page.locator("#booking .slot-btn").first().click();
      await fillDetails(page, "Mallory", "mallory@example.com");
      await tamper(page, "mallory@example.com", (body) =>
        body.replace(/\d{4}-\d\d-\d\dT[\d:.]+Z/g, edit),
      );
      await page.locator("#booking").getByRole("button", { name: "Confirm Booking" }).click();
      await expect(page.locator("#booking .alert-error"), label).toBeVisible();
      await page.unrouteAll();
    }
  });

  test("the server enforces required questions", async ({ page }) => {
    await page.goto("/");
    await openDay(page, "Kids Cut");
    await page.locator("#booking .slot-btn").first().click();
    await page.locator("#booking").getByPlaceholder("Enter child's age").fill("8");
    await fillDetails(page, "Parent", "parent@example.com");
    await tamper(page, "parent@example.com", (body) => body.replace('"age"', '"other"'));
    await page.locator("#booking").getByRole("button", { name: "Confirm Booking" }).click();
    await expect(page.locator("#booking .alert-error")).toContainText("Child's age");
  });

  test("a failed request says so and can be retried", async ({ page }) => {
    await page.goto("/");
    await openDay(page, "Classic Haircut", 4);
    await page.locator("#booking .slot-btn").first().click();
    await fillDetails(page, "Offline", "offline@example.com");
    await page.route("**/*", (route) =>
      route.request().method() === "POST" ? route.abort() : route.fallback(),
    );
    const confirm = page.locator("#booking").getByRole("button", { name: "Confirm Booking" });
    await confirm.click();
    await expect(page.locator("#booking .alert-error")).toContainText("couldn't reach the server");
    await page.unrouteAll();
    await confirm.click();
    await expect(page.locator("#booking")).toContainText("Booking Confirmed!");
  });

  test("answers from an abandoned service don't follow the customer", async ({ page }) => {
    await page.goto("/");
    await openDay(page, "Haircut + Beard Combo");
    const booking = page.locator("#booking");
    await booking.locator(".slot-btn").first().click();
    await booking.locator("select").first().selectOption("Fade");
    await booking.getByRole("button", { name: /Change time/ }).click();
    await booking.getByRole("button", { name: /Services/ }).click();
    await openDay(page, "Classic Haircut");
    await booking.locator(".slot-btn").first().click();
    await fillDetails(page, "Kim Doe", "kim@example.com");
    await expect(booking).toContainText("Confirm Your Booking");
    await expect(booking.locator(".confirm-card")).not.toContainText("Fade");
  });
});

test.describe("Time zones", () => {
  test.describe("visitor in Tokyo", () => {
    test.use({ timezoneId: "Asia/Tokyo" });

    test("only sees slots on the date they picked", async ({ page }) => {
      await page.goto("/");
      const booking = page.locator("#booking");
      await openDay(page, "Classic Haircut", 8);
      const picked = await booking.locator(".day-cell.selected").textContent();
      // Late-evening and after-midnight slots belong to different shop days
      for (const slot of ["first", "last"] as const) {
        await booking.locator(".slot-btn")[slot]().click();
        await expect(booking.locator(".selected-summary")).toContainText(new RegExp(`\\b${picked} at`));
        await booking.getByRole("button", { name: /Change time/ }).click();
        await expect(booking.locator(".slot-btn").first()).toBeVisible();
      }
    });

    test("the admin view shows the shop's clock", async ({ page }) => {
      await page.goto("/");
      await page.getByRole("button", { name: "Admin", exact: true }).click();
      const row = page.locator(".bookings-table tr", { hasText: "alex@example.com" });
      await expect(row).toContainText("9:00 AM");
    });
  });

  // Friday 9 PM in New York is already Saturday in UTC, so "tomorrow" used to become Sunday
  test("the bistro defaults to an open day on a Friday evening", async ({ page }) => {
    await page.clock.setFixedTime(new Date("2027-01-16T02:00:00Z"));
    await page.goto("/");
    await expect(page.locator('#resources input[type="date"]')).toHaveValue("2027-01-16");
  });

  test("collective scheduling picks a day the whole team works", async ({ page }) => {
    // Wednesday: the next day is Thursday, when Elena is off
    await page.clock.setFixedTime(new Date("2027-01-13T15:00:00Z"));
    await page.goto("/");
    await page.locator("#team").getByRole("button", { name: "Collective" }).click();
    await expect(page.locator("#team .team-slot-pill").first()).toBeVisible();
    await expect(page.locator("#team .team-result-header")).toContainText("2027-01-15");
  });
});

test.describe("Prerendered page", () => {
  test("hydrates cleanly when visited long after the build", async ({ page }) => {
    const errors: string[] = [];
    page.on("pageerror", (err) => errors.push(err.message));
    page.on("console", (msg) => {
      if (msg.type() === "error" && /hydrat/i.test(msg.text())) errors.push(msg.text());
    });
    await page.clock.setFixedTime(new Date(Date.now() + 40 * 24 * 60 * 60 * 1000));
    await page.goto("/");
    await expect(page.locator("#team .team-slot-pill").first()).toBeVisible();
    expect(errors).toEqual([]);
  });

  test("sends security headers and link preview metadata", async ({ page }) => {
    const response = (await page.goto("/"))!;
    expect(response.headers()["x-frame-options"]).toBe("DENY");
    expect(response.headers()["x-content-type-options"]).toBe("nosniff");
    await expect(page.locator('link[rel="canonical"]')).toHaveAttribute("href", /thebookingkit\.dev/);
    const image = await page.locator('meta[property="og:image"]').getAttribute("content");
    expect((await page.request.get(new URL(image!).pathname)).ok()).toBe(true);
    expect((await page.request.get("/sitemap.xml")).ok()).toBe(true);
    expect((await page.request.get("/robots.txt")).ok()).toBe(true);
  });
});

test.describe("Claims match the code", () => {
  test("every listed component can be installed, and none is missing", async ({ page }) => {
    const source = readFileSync(path.join(ROOT, "packages/cli/src/registry.ts"), "utf8");
    const installable = [...source.matchAll(/^    name: "(.+?)",[\s\S]*?category: "(.+?)"/gm)]
      .filter(([, , category]) => category !== "hook")
      .map(([, name]) => name);
    expect(installable.length).toBeGreaterThan(20);

    await page.goto("/");
    const listed = await page.locator(".component-item-name").allTextContents();
    expect([...listed].sort()).toEqual([...installable].sort());
    await expect(page.locator("#hero .hero-stats")).toContainText(String(installable.length));
  });

  test("every function named in the package and architecture sections is exported", async ({ page }) => {
    await page.goto("/");
    // Interfaces have no runtime value, so check those against the source
    const types = readFileSync(path.join(ROOT, "packages/server/src/index.ts"), "utf8");
    for (const [name, exports] of [
      ["@thebookingkit/core", core],
      ["@thebookingkit/server", server],
      ["@thebookingkit/db", db],
    ] as const) {
      const shown = await page
        .locator(".package-card, .arch-layer", { hasText: name })
        .filter({ has: page.locator(".package-name, .arch-layer-name", { hasText: name }) })
        .locator(".package-export-tag, .arch-item-tag")
        .allTextContents();
      const names = shown.filter((label) => /^[a-zA-Z]+$/.test(label));
      expect(names.length).toBeGreaterThan(5);
      for (const label of names) {
        const exists = label in exports || (label.endsWith("Adapter") && types.includes(label));
        expect(exists, `${label} is exported by ${name}`).toBe(true);
      }
    }
  });
});

test.describe("Accessibility", () => {
  test("only says copied when the clipboard accepted it", async ({ page }) => {
    await page.addInitScript(() => {
      navigator.clipboard.writeText = () => {
        document.documentElement.dataset.copyRefused = "true";
        return Promise.reject(new Error("denied"));
      };
    });
    await page.goto("/");
    const button = page.locator('button[aria-label="Copy install command"]').first();
    // Clicks before hydration do nothing, so repeat until one gets through
    await expect(async () => {
      await button.click();
      await expect(page.locator("html")).toHaveAttribute("data-copy-refused", "true", { timeout: 300 });
    }).toPass();
    await page.waitForTimeout(100);
    // Read once: a retrying assertion would wait for the label to reset
    expect(await button.textContent()).not.toContain("Copied");
  });

  test("every control has an accessible name", async ({ page }) => {
    await page.goto("/");
    await page.locator("#booking .service-card").first().click();
    await page.locator("#booking .day-cell:not([disabled]):not(.empty)").first().click();
    const unnamed = await page.evaluate(() =>
      [...document.querySelectorAll<HTMLElement>("button, input, select, textarea")]
        .filter((el) => {
          const labels = (el as HTMLInputElement).labels;
          return !(el.getAttribute("aria-label") || labels?.length || el.textContent?.trim());
        })
        .map((el) => el.outerHTML.slice(0, 120)),
    );
    expect(unnamed).toEqual([]);
  });

  for (const width of [375, 1440]) {
    test(`a very long name keeps the admin actions reachable at ${width}px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      await page.goto("/");
      const name = "A".repeat(80) + Date.now();
      await book(page, name, "long@example.com");
      const booking = page.locator("#booking");
      const fits = (card: string) =>
        booking.locator(card).evaluate((el) => el.scrollWidth <= el.clientWidth);
      expect(await fits(".success-section")).toBe(true);

      await booking.getByRole("button", { name: "Admin" }).click();
      const row = booking.locator(width < 768 ? ".booking-card-mobile" : ".bookings-table tr", { hasText: name });
      const cancel = await row.getByRole("button", { name: "Cancel" }).boundingBox();
      const app = await booking.locator(".stats-row").boundingBox();
      expect(cancel!.x + cancel!.width).toBeLessThanOrEqual(app!.x + app!.width);
    });
  }

  test("form errors are tied to their field", async ({ page }) => {
    await page.goto("/");
    await openDay(page, "Classic Haircut", 5);
    await page.locator("#booking .slot-btn").first().click();
    await page.locator("#booking").getByRole("button", { name: "Review Booking" }).click();
    await expect(page.getByLabel(/^Name/)).toHaveAccessibleDescription("Name is required");
  });
});
