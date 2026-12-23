import { Parser } from "@fortune-sheet/formula-parser";

// The sheet's formula engine reads a bare TRUE or FALSE as a cell address (like A1), so
// =VLOOKUP(x,A2:D9,4,FALSE) shows #NAME?. TRUE() and FALSE() work, so they're swapped in
// just before calculating. The formula as typed, saved and downloaded doesn't change.
// (Written for @fortune-sheet/formula-parser 0.2.13, pinned in package.json.)

const STRING = /"(?:[^"]|"")*"/g;
const BARE_BOOL = /(^|[^A-Za-z0-9_.$!'"])(TRUE|FALSE)(?![A-Za-z0-9_.(!:$])/gi;
const fix = (part) => part.replace(BARE_BOOL, (_, before, word) => `${before}${word.toUpperCase()}()`);

export function withBoolCalls(expr) {
  if (typeof expr !== "string" || !/true|false/i.test(expr)) return expr;
  let out = "";
  let last = 0;
  for (const m of expr.matchAll(STRING)) { // leave text in quotes alone
    out += fix(expr.slice(last, m.index)) + m[0];
    last = m.index + m[0].length;
  }
  return out + fix(expr.slice(last));
}

if (!Parser.prototype.__coredeskBoolFix) {
  const parse = Parser.prototype.parse;
  Parser.prototype.parse = function parseWithBools(expr, ...rest) {
    return parse.call(this, withBoolCalls(expr), ...rest);
  };
  Parser.prototype.__coredeskBoolFix = true;
}
