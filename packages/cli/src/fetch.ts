/**
 * Fetching source files from the component registry.
 */

import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { CliError } from "./project.js";
import { isSafeRegistryPath } from "./source.js";

/** The public component registry */
export const REGISTRY_BASE_URL = "https://docs.thebookingkit.dev/registry";

const FETCH_TIMEOUT_MS = 10_000;

/** Thrown when the registry answers 404 for a file. */
export class NotInRegistryError extends CliError {}

/**
 * Validate a `--registry` URL. Only https is allowed, except for a registry
 * served from this machine.
 *
 * @param url - URL given by the user
 * @returns The URL without a trailing slash
 */
export function parseRegistryUrl(url: string): string {
  let parsed: URL | undefined;
  try {
    parsed = new URL(url);
  } catch {
    // reported below
  }
  const isLocal =
    parsed?.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(parsed.hostname);
  if (parsed?.protocol !== "https:" && !isLocal) {
    throw new CliError(
      `Invalid --registry URL "${url}": only https:// URLs are permitted (http:// for localhost).`,
    );
  }
  return url.replace(/\/+$/, "");
}

/**
 * Fetch one source file from the registry. Inside a checkout of The Booking
 * Kit the default registry reads the working tree instead of the network.
 *
 * @param registryPath - Path within the registry (e.g. "components/foo.tsx")
 * @param registryUrl - Registry base URL from {@link parseRegistryUrl}
 * @returns The file's content, with LF line endings
 * @throws NotInRegistryError on 404, CliError on any other failure
 */
export async function fetchRegistryFile(
  registryPath: string,
  registryUrl: string,
): Promise<string> {
  if (!isSafeRegistryPath(registryPath)) {
    throw new CliError(`Refusing to use registry path "${registryPath}".`);
  }

  if (registryUrl === REGISTRY_BASE_URL) {
    const localPath = resolve("registry", "ui", "src", registryPath);
    if (existsSync(localPath)) {
      return readFileSync(localPath, "utf-8").replace(/\r\n/g, "\n");
    }
  }

  const url = `${registryUrl}/${registryPath}`;
  let response: Response;
  let body: string;
  try {
    response = await fetch(url, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
    body = await response.text();
  } catch (err) {
    const reason =
      err instanceof Error && err.name === "TimeoutError"
        ? `no answer within ${FETCH_TIMEOUT_MS / 1000} seconds`
        : err instanceof Error && err.cause instanceof Error
          ? err.cause.message || err.message
          : String(err);
    throw new CliError(
      `Could not fetch ${url}: ${reason}\nCheck your internet connection and retry.`,
    );
  }

  if (response.status === 404) {
    throw new NotInRegistryError(`HTTP 404 fetching ${url}: the file is not in the registry.`);
  }
  if (!response.ok) throw new CliError(`HTTP ${response.status} fetching ${url}`);

  // Captive portals, proxies and single-page-app hosts answer 200 with HTML.
  const isHtml =
    response.headers.get("content-type")?.includes("text/html") || /^\s*<(!doctype|html)\b/i.test(body);
  if (isHtml || body.trim() === "") {
    throw new CliError(
      `${url} returned ${isHtml ? "an HTML page" : "an empty response"} instead of source code.\n` +
      `Check the --registry URL, or whether a proxy or sign-in page is intercepting the request.`,
    );
  }
  return body.replace(/\r\n/g, "\n");
}
