import { test } from "node:test";
import assert from "node:assert";
import fs from "fs/promises";
import path from "path";
import os from "os";
import { createFSRouter } from "../fs-router.mjs";

test("fs-router - writes the synthesized index.html temp module into the matched route directory", async () => {
  // Regression test: fs-router used to pass letterpress's own package directory
  // (from theresWaldo(import.meta.url)) to dynamicRun instead of the
  // matched route's directory. That meant every index.html request required
  // the *installed package's own directory* (e.g. node_modules/@johnhenry/letterpress) to
  // be writable - unrelated to, and often less permissive than, the app's
  // own route directory - and had nothing to do with where the index.html
  // actually lived.
  const tmpRoot = await fs.mkdtemp(
    path.join(os.tmpdir(), "letterpress-fsrouter-")
  );
  const routeDir = path.join(tmpRoot, "routes");
  await fs.mkdir(routeDir, { recursive: true });
  await fs.writeFile(
    path.join(routeDir, "index.html"),
    "<p>hello ${() => 1 + 1}</p>"
  );

  const writtenPaths = [];
  const originalWriteFile = fs.writeFile;
  fs.writeFile = (filePath, ...rest) => {
    writtenPaths.push(filePath);
    return originalWriteFile(filePath, ...rest);
  };

  let response;
  try {
    const router = createFSRouter(routeDir);
    const request = new Request("http://localhost/", {
      headers: { host: "localhost" },
    });
    response = await router(request);
  } finally {
    fs.writeFile = originalWriteFile;
  }

  try {
    assert.equal(response.status, 200);
    assert.match(await response.text(), /hello 2/);
    assert.equal(writtenPaths.length, 1);
    assert.equal(
      path.dirname(writtenPaths[0]),
      routeDir,
      "temp module should be written into the matched route directory, not the letterpress package directory"
    );
  } finally {
    await fs.rm(tmpRoot, { recursive: true, force: true });
  }
});

test("fs-router - cleans up its temp module after serving an index.html route", async () => {
  const tmpRoot = await fs.mkdtemp(
    path.join(os.tmpdir(), "letterpress-fsrouter-")
  );
  const routeDir = path.join(tmpRoot, "routes");
  await fs.mkdir(routeDir, { recursive: true });
  await fs.writeFile(path.join(routeDir, "index.html"), "<p>hi</p>");

  try {
    const router = createFSRouter(routeDir);
    const request = new Request("http://localhost/", {
      headers: { host: "localhost" },
    });
    const response = await router(request);
    assert.equal(response.status, 200);

    const remaining = await fs.readdir(routeDir);
    assert.deepEqual(
      remaining.sort(),
      ["index.html"],
      "no orphaned temp-*.mjs file should remain after the request"
    );
  } finally {
    await fs.rm(tmpRoot, { recursive: true, force: true });
  }
});

const withRoutes = async (files, run) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "letterpress-fsrouter-"));
  try {
    for (const [name, content] of Object.entries(files)) {
      const file = path.join(root, name);
      await fs.mkdir(path.dirname(file), { recursive: true });
      await fs.writeFile(file, content);
    }
    const router = createFSRouter(root);
    await run((pathname, method = "GET") =>
      router(new Request(`http://localhost${pathname}`, { method }))
    );
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
};

const reply = (text) =>
  `export default (request, { params }) => new Response(\`${text} \${params.id ?? ""}\`);`;

test("fs-router - a static directory wins over a #param sibling", async () => {
  await withRoutes(
    {
      "user/#id/get.mjs": reply("dyn"),
      "user/#id/post.mjs": reply("dyn-post"),
      "user/#id/settings/get.mjs": reply("dyn-settings"),
      "user/me/get.mjs": reply("static"),
    },
    async (call) => {
      assert.equal(await (await call("/user/me")).text(), "static ");
      assert.equal(await (await call("/user/7")).text(), "dyn 7");
      // Requests the static directory cannot serve still reach the #param one.
      assert.equal(await (await call("/user/me", "POST")).text(), "dyn-post me");
      assert.equal(await (await call("/user/me/settings")).text(), "dyn-settings me");
      assert.equal((await call("/user/7", "DELETE")).status, 404);
      assert.equal(await call("/nope/7"), null);
    }
  );
});

test("fs-router - a handler with a broken import rejects instead of returning 404", async () => {
  await withRoutes(
    { "broken/get.mjs": `import "./missing.mjs";\nexport default () => new Response("x");` },
    async (call) => {
      await assert.rejects(call("/broken"), { code: "ERR_MODULE_NOT_FOUND" });
    }
  );
});

test("fs-router - serves index.html under a #param directory", async () => {
  await withRoutes({ "page/#id/index.html": "<p>page</p>" }, async (call) => {
    const response = await call("/page/1");
    assert.equal(response.status, 200);
    assert.match(await response.text(), /<p>page<\/p>/);
  });
});
