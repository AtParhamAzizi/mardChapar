((input, source) => {
  "use strict";
  const parse = JSON.parse;
  const stringify = JSON.stringify;
  const makeFunction = Function;
  const { request, variables: inputVariables, environment: inputEnvironment, response } = parse(input);
  const variables = Object.assign(Object.create(null), inputVariables);
  const environment = Object.assign(Object.create(null), inputEnvironment);
  const logs = [];
  const tests = [];
  const describe = (value) => {
    try {
      return (typeof value === "string" ? value : (stringify(value) ?? String(value))).slice(0, 512);
    } catch {
      return "[unserializable]";
    }
  };
  const syncOnly = (value) => {
    if (value && typeof value.then === "function") {
      throw new TypeError("This script API runs synchronously.");
    }
    return value;
  };
  const setvariable = (name, value) => {
    if (typeof name !== "string" || !name || name.length > 128 || /[\u0000-\u001f\u007f-\u009f]/.test(name)) {
      throw new TypeError("Use a variable name of 1 to 128 characters without control characters.");
    }
    const serialized = stringify(value);
    if (serialized === undefined || serialized.length > 65536) {
      throw new TypeError("Use a JSON value of at most 64 KiB.");
    }
    variables[name] = parse(serialized);
  };
  if (response) {
    response.json = () => {
      if (response.truncated || response.binary) throw new Error("Response JSON is unavailable in this preview.");
      return parse(response.body);
    };
    response.header = (name) => response.headers.find(
      (header) => header.name.toLowerCase() === String(name).toLowerCase()
    )?.value;
    Object.freeze(response);
  }
  const mc = Object.freeze({
    request,
    response,
    setvariable,
    getvariable(name) {
      const value = variables[name] === undefined ? environment[name] : variables[name];
      return value === undefined ? undefined : parse(stringify(value));
    },
    unsetvariable(name) { delete variables[name]; },
    setHeader(name, value) {
      if (response) throw new Error("Use setHeader in the pre-request script.");
      const key = String(name);
      request.headers = request.headers.filter((header) => header.name.toLowerCase() !== key.toLowerCase());
      request.headers.push({ name: key, value: String(value) });
    },
    assert(condition, message = "Assertion failed") {
      if (!condition) throw new Error(String(message));
    },
    test(name, check) {
      if (tests.length >= 64) throw new Error("Each script supports up to 64 tests.");
      const label = String(name).slice(0, 120);
      try {
        if (syncOnly(check()) === false) throw new Error("Check returned false.");
        tests.push({ name: label, passed: true, message: null });
      } catch (error) {
        tests.push({ name: label, passed: false, message: describe(error?.message ?? error) });
      }
    },
  });
  const log = (...values) => {
    if (logs.length < 64) logs.push(values.slice(0, 16).map(describe).join(" ").slice(0, 512));
  };
  let error = null;
  let script;
  try {
    script = makeFunction("mc", "console", '"use strict";\n' + source);
  } catch (cause) {
    error = cause instanceof SyntaxError ? "syntax" : "execution";
  }
  if (script) {
    try {
      syncOnly(script(mc, Object.freeze({ log, warn: log, error: log })));
    } catch {
      error = "execution";
    }
  }
  return stringify({ request: response || error ? null : request, variables, logs, tests, error });
})
