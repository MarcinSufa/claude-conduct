#!/usr/bin/env node
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseShell, stripPrefixes } from "./conductor-guard.mjs";

const mentionsDispatch = (s) => /\b(?:codex|grok)\b/i.test(s);
const normalized = (s) => path.basename(s ?? "").toLowerCase().replace(/\.(?:exe|cmd)$/i, "");
const exemptions = new Set(["--version", "-V", "--help", "-h", "help"]);
const RUNS_COMMAND = new Set(["jobq", "pueue", "watch", "ssh", "parallel", "script", "time", "strace", "systemd-run", "tmux", "screen", "su", "runuser", "setpriv", "taskset", "chrt"]);
const READERS = new Set(["grep", "egrep", "fgrep", "rg", "ag", "which", "type", "ls", "cat", "head", "tail", "less", "more", "wc", "git", "echo", "printf"]);

function isExempt(name, args) {
  if (args.length === 1 && exemptions.has(args[0])) return true;
  if ((args[0] === "login" || args[0] === "logout") && name !== "") return true;
  return name === "grok" && args[0] === "models";
}

// ponytail: Scripts on disk and interpreter code read from files or stdin are invisible to this hook; only inline -c/-e/-E/-p/-r code is inspected. Aliases and shell functions are invisible too; unresolved `$` words (positional, arrays, patterns, arithmetic) are allowed unless their path basename is codex/grok. Upgrade path is a codex/grok wrapper first in PATH that checks CONDUCT_RUN_ID.
function inspect(command, depth = 0, inherited = new Map()) {
  if (depth > 3) return true;
  let commands;
  try { commands = parseShell(command); }
  catch { return mentionsDispatch(command); }
  const vars = new Map(inherited);
  for (const parsed of commands) {
    const words = parsed.words;
    let i = 0;
    while (i < words.length) {
      const assignment = /^([A-Za-z_]\w*)=(.*)$/s.exec(words[i]);
      if (!assignment) break;
      vars.set(assignment[1], assignment[2]);
      i++;
    }
    if (["export", "declare", "local", "readonly", "typeset"].includes(words[i])) {
      for (const word of words.slice(i + 1)) {
        if (word.startsWith("-")) continue;
        const assignment = /^([A-Za-z_]\w*)=(.*)$/s.exec(word);
        if (assignment) vars.set(assignment[1], assignment[2]);
      }
    }
  }
  const lookupNamesDispatch = commands.some((parsed) => {
    if (["for", "select", "case"].includes(normalized(parsed.words[0]))) return false;
    const commandWords = stripPrefixes(parsed.words);
    const name = normalized(commandWords[0]);
    if ((name === "codex" || name === "grok") && isExempt(name, commandWords.slice(1))) return false;
    return parsed.words.some((part) => ["codex", "grok"].includes(normalized(part)));
  });
  for (const parsed of commands) if (inspectWords(parsed.words, depth, command, vars, parsed.stdin, lookupNamesDispatch)) return true;
  return false;
}

function inspectWords(inputWords, depth, raw = "", vars = new Map(), stdin = [], lookupNamesDispatch = false) {
  if (depth > 3) return true;
  let words = inputWords;
  if (!words.length) return false;
  if (normalized(words[0]) === "command" && ["-v", "-V"].includes(words[1])) return false;
  words = stripPrefixes(words);
  if (!words.length) return false;
  if (/^(?:\$|`)/.test(words[0])) {
    const expanded = expandWord(words[0], vars);
    if (expanded.substitution) return lookupNamesDispatch;
    if (!expanded.unknown) {
      const expandedWords = expanded.value.split(/\s+/).filter(Boolean);
      return inspectWords([...expandedWords, ...words.slice(1)], depth + 1, raw, vars, stdin, lookupNamesDispatch);
    }
    const name = normalized(expanded.value);
    return (name === "codex" || name === "grok") && !isExempt(name, words.slice(1));
  }
  let name = normalized(words[0]), args = words.slice(1);
  if (/^@openai\/codex(?:@.*)?$/i.test(words[0])) name = "codex";
  if (name === "npx" || name === "bunx") {
    const packageName = args.find((x) => x === "codex" || /^@openai\/codex(?:@.*)?$/i.test(x));
    if (packageName) { name = "codex"; args = args.slice(args.indexOf(packageName) + 1); }
  }
  if (name === "pnpm" && args[0] === "dlx") {
    const packageName = args.slice(1).find((x) => x === "codex" || /^@openai\/codex(?:@.*)?$/i.test(x));
    if (packageName) { name = "codex"; args = args.slice(args.indexOf(packageName) + 1); }
  }
  if (name === "npm" && ["exec", "x"].includes(args[0])) {
    const readings = npmExecCommand(args.slice(1));
    return readings.some(({ calls, words: command }) =>
      calls.some((code) => inspect(expand(code, vars), depth + 1)) || inspectWords(command, depth, raw, vars, stdin, lookupNamesDispatch));
  }
  if (name === "bun" && args[0] === "x") { args = args.slice(1); name = "runner"; }
  if (name === "pueue" && args[0] === "add") { const d = args.indexOf("--"); if (d >= 0) { args = args.slice(d + 1); name = "runner"; } }
  if (name === "runner") return inspectWords(args, depth, raw, vars, stdin, lookupNamesDispatch);
  if (name === "codex" || name === "grok") return !isExempt(name, args);
  if (READERS.has(name) || (name === "jobq" && args[0] !== "add")) return false;
  if (name === "eval") return inspect(expand(args.join(" "), vars), depth + 1, vars);
  if (name === "find") {
    for (let i = 0; i < args.length; i++) {
      if (!["-exec", "-execdir", "-ok", "-okdir"].includes(args[i])) continue;
      let end = i + 1;
      while (end < args.length && args[end] !== ";" && args[end] !== "+") end++;
      if (inspectWords(args.slice(i + 1, end), depth, raw, vars, [], lookupNamesDispatch)) return true;
      i = end;
    }
    return false;
  }
  if (name === "cmd") {
    const run = args.findIndex((arg) => /^\/\/?[ck]$/i.test(arg));
    return run >= 0 && inspect(expandCmd(args.slice(run + 1).join(" "), vars), depth + 1, vars);
  }
  if (name === "powershell" || name === "pwsh") return powershellDispatches(args);
  if (["bash", "sh", "zsh", "dash"].includes(name)) {
    let commandFlag = false;
    let readStdin = false;
    let operand;
    for (let i = 0; i < args.length; i++) {
      const arg = args[i];
      if (arg === "--") {
        operand = args[i + 1];
        break;
      }
      if (["--rcfile", "--init-file"].includes(arg)) { i++; continue; }
      if (/^[-+][A-Za-z]+$/.test(arg)) {
        if (arg.includes("c")) commandFlag = true;
        if (arg.startsWith("-") && arg.includes("s")) readStdin = true;
        for (const letter of arg.slice(1)) if (letter === "o" || letter === "O") i++;
        continue;
      }
      if (arg.startsWith("-")) continue;
      operand = arg;
      break;
    }
    if (commandFlag) return operand === undefined || inspect(expand(operand, vars), depth + 1, vars);
    const hasScript = operand !== undefined && operand !== "-" && !readStdin;
    return !hasScript && (stdin.some(mentionsDispatch) || mentionsDispatch(raw));
  }
  const inlineFlags = { __proto__: null, node: ["-e", "--eval", "-p", "--print"], nodejs: ["-e", "--eval", "-p", "--print"], bun: ["-e", "--eval", "-p", "--print"], perl: ["-e", "-E"], ruby: ["-e"], php: ["-r"] };
  const flags = inlineFlags[name] ?? (/^python[\d.]*$/.test(name) ? ["-c"] : null);
  if (flags) for (let i = 0; i < args.length; i++) {
    if (flags.includes(args[i]) || (args[i].startsWith("-") && !args[i].startsWith("--") && args[i].length > 2 && flags.some((f) => f.length === 2 && args[i].endsWith(f[1])))) { if (mentionsDispatch(args[i + 1] ?? "")) return true; i++; }
    else if (args[i].startsWith("-")) continue;
    else break;
  }
  if (!RUNS_COMMAND.has(name)) return false;
  const dashDash = words.indexOf("--", 1);
  if (dashDash > 0 && inspectWords(words.slice(dashDash + 1), depth, raw, vars, [], lookupNamesDispatch)) return true;
  for (let i = 1; i < words.length; i++) {
    const laterName = normalized(words[i]);
    if (laterName === "codex" || laterName === "grok") return inspectWords(words.slice(i), depth, raw, vars, [], lookupNamesDispatch);
    if (/\s/.test(words[i]) && inspect(words[i], depth + 1, vars)) return true;
  }
  return false;
}

const NPM_VALUE_FLAGS = new Set(["-p", "--package", "-c", "--call", "-w", "--workspace", "--registry", "--cache", "--userconfig", "--globalconfig", "--prefix", "--loglevel", "--node-options", "--script-shell", "--before"]);

// An unlisted `--flag word` may be a boolean flag before the command or a flag taking `word` as its value; both readings are returned so neither hides a dispatch.
function npmExecCommand(args, start = 0, calls = []) {
  for (let i = start; i < args.length; i++) {
    const arg = args[i];
    if (arg === "--") return [{ calls, words: args.slice(i + 1) }];
    if (!arg.startsWith("-")) {
      const rest = args.slice(i);
      const delimiter = rest.indexOf("--");
      if (delimiter >= 0) rest.splice(delimiter, 1);
      return [{ calls, words: rest }];
    }
    const [flag, inline] = arg.split(/=(.*)/s);
    if (inline === undefined && !NPM_VALUE_FLAGS.has(flag) && i + 1 < args.length && !args[i + 1].startsWith("-")) {
      return [...npmExecCommand(args, i + 1, [...calls]), ...npmExecCommand(args, i + 2, [...calls])];
    }
    const value = inline ?? (NPM_VALUE_FLAGS.has(flag) ? args[++i] : undefined);
    if ((flag === "-c" || flag === "--call") && value !== undefined) calls.push(value);
  }
  return [{ calls, words: [] }];
}

function expand(code, vars) {
  return expandWord(code, vars).value;
}

// PowerShell syntax is not parsed: any mention in its arguments or in a decoded -EncodedCommand denies.
function powershellDispatches(args) {
  for (let i = 0; i < args.length - 1; i++) {
    const flag = args[i].slice(1).toLowerCase();
    if (!/^[-/]e/i.test(args[i]) || (flag !== "ec" && !"encodedcommand".startsWith(flag))) continue;
    if (mentionsDispatch(Buffer.from(args[i + 1], "base64").toString("utf16le"))) return true;
  }
  return mentionsDispatch(args.join(" "));
}

function expandCmd(text, vars) {
  const byUpper = new Map([...vars].map(([k, v]) => [k.toUpperCase(), v]));
  return text.replace(/%([^%\s=]+)%/g, (match, name) => byUpper.get(name.toUpperCase()) ?? match);
}

function expandWord(word, vars) {
  let unknown = false;
  const value = word.replace(/\$([A-Za-z_]\w*)|\$\{([A-Za-z_]\w*)(?::-(.*?))?\}/g, (match, short, long, fallback) => {
    const name = short ?? long;
    if (vars.has(name)) {
      const value = vars.get(name);
      return long && fallback !== undefined && value === "" ? fallback : value;
    }
    if (long && fallback !== undefined) return fallback;
    unknown = true;
    return match;
  });
  const substitution = /^(?:\$\(|`)/.test(value);
  if (!substitution && value === word) unknown = true;
  return { value, unknown, substitution };
}

export function shouldDeny(payload, env = process.env) {
  if (!["Bash", "Monitor"].includes(payload?.tool_name)) return false;
  if (env.CONDUCT_RUN_ID && !payload?.agent_id) return false;
  const raw = String(payload.tool_input?.command ?? "");
  return inspect(raw, 0, new Map(Object.entries(env)));
}

const DENY = { hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason: "dispatch-guard: codex/grok dispatch outside a step-runner run (CONDUCT_RUN_ID unset); start it through step-runner.mjs" } };

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  let payload;
  try { payload = JSON.parse(readFileSync(0, "utf8")); }
  catch (err) {
    process.stderr.write(`dispatch-guard: unreadable hook input (${err.message}); blocking to stay safe\n`);
    process.exit(2);
  }
  let deny;
  try { deny = shouldDeny(payload); }
  catch (err) {
    process.stderr.write(`dispatch-guard: internal error (${err.message}); blocking to stay safe\n`);
    process.exit(2);
  }
  if (deny) process.stdout.write(JSON.stringify(DENY) + "\n");
}
