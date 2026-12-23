# Letterpress API Documentation

## Table of Contents

1. [createRouter](#createRouter)
2. [router.endpoint and matching rules](#routerendpoint-and-matching-rules)
3. [router.mount](#routermount)
4. [createRoute](#createRoute)
5. [createFSRouter](#createfsrouter)
6. [createRewriter](#createrewriter)
7. [Utility Functions](#utility-functions)

## createRouter

Creates a new router instance.

```typescript
function createRouter(init?: RouterInit): Router;
```

### Parameters

- `init` (optional): Configuration options for the router

  ```typescript
  type RouterInit = {
    baseUrl?: string;
    defaultHandler?: Route;
    errorHandler?: (
      error: Error,
      request: Request
    ) => Response | Promise<Response>;
    cache?: CacheOptions;
  };
  ```

  `baseUrl` and `cache` are accepted by the types but currently ignored.
  `defaultHandler` answers unmatched requests (by default `404 Not Found`);
  `errorHandler` answers when a handler throws or rejects (by default
  `500 Internal Server Error`). The `headers`, `status`, `statusText` and
  `streaming` options of [createRoute](#createRoute) are also accepted and
  apply to every template route.

### Returns

Returns a `Router` instance, which is a function that can be used as a request handler and also has an `endpoint` method for defining routes.

### Example

```javascript
import { createRouter } from "@johnhenry/letterpress";

const router = createRouter({
  errorHandler: (error, request) => {
    console.error("Error:", error);
    return new Response("An error occurred", { status: 500 });
  },
});

router.endpoint`GET /users/:id`(async (request, { params }) => {
  return new Response(params.id);
});
```

## router.endpoint and matching rules

`` router.endpoint`METHOD /path [Header matchers]` `` returns a function that
takes either a response template or a handler
`(request, context) => Response`, and returns the router. The context holds
`params`, `method` and `headers` (the request's).

- Routes are tried in the order they were registered; the first match wins.
- The method must match exactly (`HEAD` does not match a `GET` route).
- The path is compared with the URL's `pathname` as it is (not URL-decoded),
  and a trailing slash is significant.
- `:name` matches one path segment. A name is made of letters, digits and `_`,
  so `:user-id` is the param `user` followed by the text `-id`. A param may be
  called `method` or `headers`; read it from `context.params`.
- Other text is literal, including `.` and `+`. Strings and numbers
  substituted into the path (`` GET /users/${"admin"} ``) are always literal.
- A `(...)` group and a `?` after a param are regular-expression syntax:
  `/users/:id(/posts)?` matches `/users/1` and `/users/1/posts`, and
  `/users/:id?` matches `/users/` and `/users/1` (but not `/users`). A
  backslash escape (`\\(` as typed in the template) is kept. Params are read
  from groups by position, so put a group only after the last param. A group
  does not constrain a param, and `(?:...)` followed by a letter, digit or `_`
  is read as a param name.

Header matchers: `[Name]` (present), `[!Name]` (absent),
`[Name: pattern *]` (`*` matches any run of characters), and `=`, `^=`, `$=`,
`*=`, `~=` (regular expression; prefix `(?i)` to ignore case), `>`, `<`, `>=`,
`<=`. A leading `!` negates any of them.

## router.mount

`router.mount(prefix, subHandler)` forwards every request whose path is
`prefix` or starts with `prefix/` to `subHandler` (a function, or an object
with a `.fetch` method, such as another router), with the prefix removed from
the path and the query string kept. The sub-handler receives
`{ mountPrefix }` as its second argument.

```javascript
const api = createRouter();
api.endpoint`GET /users``[]`;
router.mount("/api", api); // GET /api/users -> api's GET /users
```

## createRoute

Creates a new route handler.

```typescript
function createRoute(
  init?: RouteInit
): (template: TemplateStringsArray, ...substitutions: any[]) => Route;
```

### Parameters

- `init` (optional): Configuration options for the route

  ```typescript
  type RouteInit = {
    headers?: HeadersInit | Headers;
    status?: number;
    statusText?: string;
    streaming?: boolean;
  };
  ```

### Returns

Returns a function that takes a template literal and returns a `Route` (a request handler function).

### Example

```javascript
import { createRoute } from "@johnhenry/letterpress";

const userRoute = createRoute({ streaming: true })`
HTTP/1.1 200 OK
Content-Type: application/json

{
  "id": ${(_, { params }) => params.id},
  "name": "John Doe",
  "email": "john@example.com"
}
`;
```

A function substitution receives `(request, context)`. The context has
`setHeader(name, value)`, `setStatus(status, statusText)`,
`setStatusText(statusText)` and `response.headers`, plus whatever the caller
passed (for a router route: `params`, `method` and the request's `headers`).
A status line in the template takes precedence over `setStatus`.

## createFSRouter

Routes requests to files under a directory. Node only.

```javascript
import { createFSRouter } from "@johnhenry/letterpress/fs";

const router = createFSRouter("./routes", defaultHandler); // defaultHandler is optional
```

For `GET /user/me` the router looks in `routes/user/me/` for `get.mjs`, then
`index.html`, then `all.mjs`. A `.mjs` file's default export is called with
`(request, { params })`. A directory named `#name` matches any segment and
sets `params.name`. A directory with the exact name is tried first; `#`
directories are tried when it has nothing to serve for the request.

The router resolves to `null` when no directory matches the path, and calls
`defaultHandler(request, { params })` (by default a 404) when a directory
matches but has no file for the method. A file that fails to import, or a
handler that throws, rejects the returned promise.

`index.html` is evaluated as a template literal, not read as plain text (see
the README's "Honest limitations"). It answers any method that has no `.mjs`
file of its own, and each request writes a temporary module next to it, so
that directory must be writable.

## createRewriter

Rewrites requests before they reach a handler and responses on the way out.

```javascript
import { createRewriter } from "@johnhenry/letterpress/rewrite";

const rewriter = createRewriter([
  {
    match: { path: /^\/api\/v1\/(.*)/, method: "GET" }, // both optional
    action: {
      rewritePath: "/api/v2/$1",
      setHeader: { "x-rewritten": "1" },
      removeHeader: ["x-debug"],
    },
  },
]);

const handler = rewriter.middleware(async (request) => new Response("ok"));
```

- A string `match.path` matches that path and anything below it (`/api`
  matches `/api/users`, not `/apiary`). A RegExp is tested against the path.
- `rewritePath` replaces the whole path for a string match, and the matched
  part (with `$1` references) for a RegExp.
- `setHeader` and `removeHeader` apply to both the request and the response;
  `setStatus` applies to the response only.
- `rewriteRequest(request)` and `rewriteResponse(response, request)` apply the
  rules directly.
- `addRule(rule)`, `removeRule(index)` and `getRules()` manage them. `addRule`
  turns a string such as `"/^\\/old/"` (wrapped in slashes and using regular
  expression syntax other than `.`) into a RegExp; `"/api/"` stays a string.

## Utility Functions

Letterpress provides several utility functions to help with request and response handling:

> Note: `@johnhenry/letterpress` does not export a `serve` function. To run a server, pair it with [leserve](https://www.npmjs.com/package/@johnhenry/leserve) (imported directly, e.g. `import serve from "@johnhenry/leserve"`) or any server of your choice. To build a `Request`/`Response` from a template literal, use `createRequest`/`createResponse` (forgiving) or `tagRequest`/`tagResponse` (strict -- see below for the difference).

### createRequest

Creates a new `Request` object from a template literal.

```javascript
import { createRequest } from "@johnhenry/letterpress";

const request = await createRequest()`
GET /api/users HTTP/1.1
Accept: application/json
`;
```

### createResponse

Creates a new `Response` object from a template literal.

```javascript
import { createResponse } from "@johnhenry/letterpress";

const response = await createResponse`
HTTP/1.1 200 OK
Content-Type: application/json

{"message": "Hello, World!"}
`;
```

### tagRequest

A strict, from-scratch parser of raw HTTP-request text (see the README's
`createRequest`/`tagRequest` comparison table for the difference). The
request line is required. Substitutions are spliced in verbatim -- never
re-scanned for `"\n"`/`":"` -- so a substituted header value can safely
contain either. A binary substitution (`Blob`/`Uint8Array`/`ArrayBuffer`/
`ReadableStream`/`FormData`/`URLSearchParams`) becomes the real request
body, but must be the sole content of the body -- combining it with other
text throws.

```javascript
import { tagRequest } from "@johnhenry/letterpress";

const request = await tagRequest()`POST /users HTTP/1.1
Host: example.com
Content-Type: application/x-www-form-urlencoded
Content-Length: 49

name=FirstName+LastName&email=bsmth%40example.com`;

// Defaults for anything the template doesn't specify -- headers only.
// Method, URL, status, and body always come from the parsed template
// text, never from defaults.
const request2 = await tagRequest({ headers: { host: "example.com" } })`POST /users HTTP/1.1
Content-Type: application/x-www-form-urlencoded
Content-Length: 49

name=FirstName+LastName&email=bsmth%40example.com`;

// Sugar for the one common case -- throws if headers.host/Host is also set
const request3 = await tagRequest({ host: "example.com" })`POST /users HTTP/1.1
Content-Type: application/x-www-form-urlencoded
Content-Length: 49

name=FirstName+LastName&email=bsmth%40example.com`;
```

### tagResponse

The response-side counterpart to `tagRequest` -- itself a tagged-template
function (uncurried, like `createResponse`), requiring a status line.

```javascript
import { tagResponse } from "@johnhenry/letterpress";

const response = await tagResponse`HTTP/1.1 201 Created
Content-Type: application/json
Location: http://example.com/users/123

{
  "message": "New user created",
  "user": { "id": 123, "firstName": "Example", "lastName": "Person", "email": "bsmth@example.com" }
}`;
```

### HTTPExpression

A tagged-template function for matching HTTP requests against a method/path/header pattern. It returns an object with `test(request)` and `exec(request)` methods — not `.method`/`.path`/`.version` properties.

```javascript
import { HTTPExpression } from "@johnhenry/letterpress";

const expr = HTTPExpression`GET /users/:id`;

expr.test(new Request("https://example.com/users/123")); // true

expr.exec(new Request("https://example.com/users/123"));
// { id: '123', method: 'GET', headers: Headers {} }
```

### deconstruct

A low-level tagged-template helper that breaks a template literal down into its raw pieces, without evaluating substitutions into a final string. Returns `{ strings, substitutions, raw }`.

```javascript
import { deconstruct } from "@johnhenry/letterpress";

const { strings, substitutions, raw } = deconstruct`
POST /api/users HTTP/1.1
Content-Type: application/json

{"name": "${"John Doe"}"}
`;
```

### cook

A low-level tagged-template helper that concatenates a template literal's strings and substitutions back into a single string (the inverse of `deconstruct`).

```javascript
import { cook } from "@johnhenry/letterpress";

const message = cook`GET /api/users/${123} HTTP/1.1`;
// "GET /api/users/123 HTTP/1.1"
```

This API documentation provides an overview of the main functions and utilities provided by the Letterpress library. For more detailed information on specific use cases and advanced features, please refer to the README.md and the source code.
