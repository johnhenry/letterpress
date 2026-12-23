export const InlineParameter = ({
  name,
  type = "string",
  optional = false,
  transform = (x) => x,
}) => {
  return { type: "inlineParam", name, paramType: type, optional, transform };
};

export const HeaderMatch = ({
  name,
  operator = "exists",
  value,
  negate = false,
}) => {
  return { type: "headerMatch", name, operator, value, negate };
};

// Key under which exec() also exposes the path params on their own, so that
// params named `method` or `headers` survive the request's own method/headers.
export const PATH_PARAMS = Symbol("letterpress.pathParams");

// Turn a path pattern into regex source. Literal text is escaped; the regex
// syntax that stays live is a `(...)` group (with its quantifier), a `?` after
// a `:param`, and an explicit backslash escape.
const pathToRegExpSource = (pattern) => {
  let source = "";
  let depth = 0;
  for (let i = 0; i < pattern.length; i++) {
    const char = pattern[i];
    if (char === "\\") {
      source += char + (pattern[++i] ?? "");
    } else if (char === "(") {
      depth++;
      source += char;
    } else if (depth > 0) {
      source += char;
      if (char === ")" && --depth === 0) {
        const quantifier = pattern
          .slice(i + 1)
          .match(/^(?:[?*+]|\{\d+(?:,\d*)?\})\??/);
        if (quantifier) {
          source += quantifier[0];
          i += quantifier[0].length;
        }
      }
    } else if (char === "?" && /:\w+$/.test(source)) {
      source += char;
    } else {
      source += escapeRegExpLiteral(char);
    }
  }
  return source;
};

export const HTTPExpression = (strings, ...expressions) => {
  let method,
    pathPattern = "",
    headerMatchers = [];
  let currentPart = "METHOD";
  let buffer = "";

  const processBuffer = () => {
    if (currentPart === "METHOD") {
      method = buffer.trim();
      currentPart = "PATH";
    } else if (currentPart === "PATH") {
      pathPattern += buffer;
    }
    buffer = "";
  };
  // Substituted strings and numbers, held aside so they are matched literally
  const literals = [];

  for (let i = 0; i < strings.length; i++) {
    const str = strings[i];
    for (let j = 0; j < str.length; j++) {
      const char = str[j];
      if (char === " " && currentPart === "METHOD") {
        processBuffer();
      } else if (char === "[" && currentPart !== "HEADER_VALUE") {
        processBuffer();
        currentPart = "HEADERS";
        buffer = "[";
      } else if (char === "]" && currentPart === "HEADERS") {
        buffer += char;
        headerMatchers.push(parseHeaderMatcher(buffer));
        buffer = "";
      } else {
        buffer += char;
      }
    }

    processBuffer();

    if (i < expressions.length) {
      const expr = expressions[i];
      if (expr && expr.type === "inlineParam") {
        pathPattern += `:${expr.name}`;
      } else if (expr && expr.type === "headerMatch") {
        headerMatchers.push(createHeaderMatcherFunction(expr));
      } else if (
        currentPart === "PATH" &&
        (typeof expr === "string" || typeof expr === "number")
      ) {
        pathPattern += `\u0000${literals.push(String(expr)) - 1}\u0000`;
      }
    }
  }

  pathPattern = pathPattern.trim();
  const pathRegex = new RegExp(
    "^" +
      pathToRegExpSource(pathPattern)
        .replace(/:\w+/g, "([^/]+)")
        .replace(/\u0000(\d+)\u0000/g, (_, i) => escapeRegExpLiteral(literals[i])) +
      "$"
  );
  const paramNames = (pathPattern.match(/:\w+/g) || []).map((p) => p.slice(1));

  return {
    test(request) {
      if (request.method !== method) return false;
      if (!pathRegex.test(new URL(request.url).pathname)) return false;
      return headerMatchers.every((matcher) => matcher(request.headers));
    },
    exec(request) {
      if (!this.test(request)) return null;
      const match = new URL(request.url).pathname.match(pathRegex);
      const params = Object.fromEntries(
        paramNames.map((name, i) => [name, match[i + 1]])
      );
      const result = { ...params, method, headers: request.headers };
      return Object.defineProperty(result, PATH_PARAMS, { value: params });
    },
  };
};

const parseHeaderMatcher = (headerString) => {
  // Header name stops at ':' (colon form, e.g. `[Authorization: Bearer *]`)
  // as well as at any operator character (`=~^$*<>`, e.g. `[Authorization^=Bearer]`).
  // Without excluding ':' here, a colon-form matcher gets its ": Bearer"
  // folded into the header *name*, which then throws when passed to
  // `Headers.get()` (colons/whitespace are invalid header-name characters).
  const match = headerString.match(
    /\[(!?)([^=~^$*<>:]+)(?:(:)\s*|([=~^$*<>]+))?(.+)?\]/
  );
  if (!match) {
    throw new Error(`Invalid header matcher: ${headerString}`);
  }
  const [, negation, name, colon, operator, value] = match;
  return createHeaderMatcherFunction({
    name: name.trim(),
    // Colon form has no operator character of its own; treat the value
    // that follows the ':' as a wildcard-match pattern (`*` matches any
    // run of characters), so `[Authorization: Bearer *]` matches any
    // bearer token instead of requiring an exact value.
    operator: colon ? "wildcard" : operator?.trim(),
    value: value?.trim(),
    negate: !!negation,
  });
};

const escapeRegExpLiteral = (str) =>
  str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const wildcardToRegExp = (pattern) =>
  new RegExp(
    "^" + pattern.split("*").map(escapeRegExpLiteral).join(".*") + "$"
  );

const createHeaderMatcherFunction = ({ name, operator, value, negate }) => {
  return (headers) => {
    const headerValue = headers.get(name);
    const exists = headers.has(name);
    let match = false;

    if (!operator || operator === "exists") {
      match = exists;
    } else if (!exists) {
      match = false;
    } else {
      switch (operator) {
        case "=":
          match = headerValue === value;
          break;
        case "~=": {
          let regex = value || "";
          let flags = "";
          if (regex.startsWith("(?i)")) {
            regex = regex.slice(4);
            flags = "i";
          }
          match = new RegExp(regex, flags).test(headerValue);
          break;
        }
        case "^=":
          match = headerValue.startsWith(value || "");
          break;
        case "$=":
          match = headerValue.endsWith(value || "");
          break;
        case "*=":
          match = headerValue.includes(value || "");
          break;
        case "wildcard":
          match = wildcardToRegExp(value || "").test(headerValue);
          break;
        case ">":
          match = parseFloat(headerValue) > parseFloat(value || "0");
          break;
        case "<":
          match = parseFloat(headerValue) < parseFloat(value || "0");
          break;
        case ">=":
          match = parseFloat(headerValue) >= parseFloat(value || "0");
          break;
        case "<=":
          match = parseFloat(headerValue) <= parseFloat(value || "0");
          break;
        default:
          match = false;
      }
    }
    return negate ? !match : match;
  };
};

export default HTTPExpression;
