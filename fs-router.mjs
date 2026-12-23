/**
 * @file fs-router.mjs
 * @description Implements a filesystem-based router for handling HTTP requests.
 * This router maps URL paths to directory structures and matches HTTP methods to
 * corresponding JavaScript modules (.mjs files).
 */

import fs from "fs/promises";
import path from "path";
import { pathToFileURL } from "url";
import dynamicRun from "./utility/dynamic-run.mjs";
const ALL = "all";
import theresWaldo from "theres-waldo";
const { dir } = theresWaldo(import.meta.url);

/**
 * @typedef {import('./types').Route} Route
 */

/**
 * Creates a filesystem-based router
 * @param {string} baseDir - The base directory for routing
 * @returns {Route} A Route function
 *
 * @description
 * This function creates a router that maps URL paths to a directory structure.
 * It looks for files named [http method].mjs in the corresponding directories
 * and executes the default exported function from these files.
 *
 * Directory Structure:
 * The router expects a directory structure that mirrors the URL path structure.
 * For example, for a URL path /user/profile, the directory structure would be:
 *
 * /baseDir
 *   /user
 *     /profile
 *       get.mjs
 *       post.mjs
 *       ...
 *
 * Path Parameters:
 * Path parameters are denoted by directories starting with '#'.
 * For example, /user/#id would match a URL like /user/123, and the 'id' parameter
 * would be available in the request object passed to the handler function.
 *
 * Handler Functions:
 * Each [http method].mjs file should export a default function of type Route.
 * This function will receive the request object, augmented with a 'params' property
 * containing any path parameters.
 *
 * @example
 * // Usage:
 * import { createFSRouter } from './fs-router.mjs';
 * import path from 'path';
 *
 * const baseDir = path.join(process.cwd(), 'routes');
 * const router = createFSRouter(baseDir);
 *
 * // Then use this router with your server implementation
 * server.on('request', async (req, res) => {
 *   const result = await router(req);
 *   if (result) {
 *     // Handle the result
 *   } else {
 *     // Handle 404 Not Found
 *   }
 * });
 */
export function createFSRouter(
  baseDir,
  defaultHandler = () => new Response("not found", { status: 404 })
) {
  // Walk the segments, preferring a directory with the exact name and falling
  // back to `#param` directories when the exact one has nothing to serve.
  // Resolves to null when no directory path matches, and to a result without
  // a `file` when one does but holds no handler for the method.
  const findRoute = async (directory, segments, method, params) => {
    if (segments.length === 0) {
      for (const name of [`${method}.mjs`, "index.html", `${ALL}.mjs`]) {
        const file = path.join(directory, name);
        try {
          await fs.access(file);
          return { directory, file, params, html: name === "index.html" };
        } catch (error) {
          if (error.code !== "ENOENT") throw error;
        }
      }
      return { params };
    }

    const [segment, ...rest] = segments;
    const dirents = (
      await fs.readdir(directory, { withFileTypes: true })
    ).filter((dirent) => dirent.isDirectory());
    const candidates = [
      ...dirents.filter(({ name }) => name === segment),
      ...dirents.filter(({ name }) => name !== segment && name.startsWith("#")),
    ];

    let unhandled = null;
    for (const { name } of candidates) {
      const found = await findRoute(
        path.join(directory, name),
        rest,
        method,
        name.startsWith("#") ? { ...params, [name.slice(1)]: segment } : params
      );
      if (found?.file) return found;
      unhandled ??= found;
    }
    return unhandled;
  };

  return async function fsRouter(req) {
    const { pathname } = new URL(req.url, `http://${req.headers.host}`);
    const method = req.method.toLowerCase();

    // Split the pathname into segments
    const segments = pathname.split("/").filter(Boolean);

    const route = await findRoute(baseDir, segments, method, {});
    if (!route) {
      return null; // No matching path found
    }
    const { directory, file: methodFile, params, html } = route;
    if (!methodFile) {
      return defaultHandler(req, { params });
    }

    // Errors from here on (a broken import, a handler that throws) are real
    // failures and reach the caller rather than the defaultHandler.
    let module;
    if (html) {
      const file = await fs
        .readFile(methodFile, { encoding: "utf-8" })
        .catch((e) => {
          console.error(e);
          return "";
        });
      const data = `import {createRoute} from ${JSON.stringify(
        pathToFileURL(path.join(dir, "./index.mjs")).href
      )};
        export default createRoute()\`${file}\``;
      // Write the synthesized temp module next to the matched route's
      // index.html (directory), not into letterpress's own package
      // directory (dir). Writing into the package dir means every
      // index.html request requires the installed package directory
      // (e.g. node_modules/@johnhenry/letterpress) to be writable, which
      // commonly isn't true in production (read-only installs/
      // containers), and has nothing to do with the route being served.
      module = await dynamicRun(data, directory);
    } else {
      module = await import(pathToFileURL(methodFile).href);
    }
    const handler = module.default;
    if (typeof handler !== "function") {
      throw new Error(`${methodFile} does not export a default function`);
    }
    return handler(req, { params });
  };
}
