#!/usr/bin/env node
/**
 * Checks a report's subgroup table against the one subgroup list every report
 * uses (data/study/report-subgroups.v1.json, docs/study/subgroups.md).
 *
 * A report is JSON:
 *   { "countUnit": "people", "dimensions": {
 *       "sex": { "totalPeople": 24, "cells": [
 *          { "level": "female", "nPeople": 14, "estimate": 31.2, "lower": 24.0, "upper": 38.9 },
 *          { "level": "male", "nPeople": 10, "estimate": 35.0, "lower": 26.1, "upper": 44.2 },
 *          { "level": "other-or-undisclosed", "suppressed": true } ] },
 *       "snrClass": { "notRecorded": "the source data has no noise measurement" }, ... } }
 *
 * What fails: a dimension left out (silence reads as "no difference"); a
 * count of clips instead of people (one voice's 200 takes are not 200
 * learners); an estimate on fewer people than the minimum, or without its
 * interval; a suppressed cell that still shows a number, or whose count a
 * reader can get by subtraction; a merge nobody pre-specified.
 *
 *   node qa/eval/subgroups.mjs report.json
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
export const SUBGROUP_LIST = JSON.parse(readFileSync(path.join(here, "../../data/study/report-subgroups.v1.json"), "utf8"));

/** The cell names a dimension allows: each level, and each pre-specified merge ("a+b"). */
export function allowedCells(dim) {
  return new Set([...dim.levels, ...(dim.merge || []).filter((g) => g.length > 1).map((g) => g.join("+"))]);
}

function checkCell(cell, dim, min, fail) {
  const where = `${dim.id}/${cell.level}`;
  if (!allowedCells(dim).has(cell.level)) fail(`${where}: not a level or a pre-specified merge of ${dim.id}`);
  if (cell.suppressed) {
    if (cell.estimate != null || cell.lower != null || cell.upper != null || cell.nPeople != null) fail(`${where}: a suppressed cell shows a number`);
    return;
  }
  if (!Number.isInteger(cell.nPeople) || cell.nPeople < 0) return fail(`${where}: nPeople must be a whole number of people`);
  if (cell.nPeople < min) fail(`${where}: ${cell.nPeople} people is under the minimum of ${min}; suppress or use a pre-specified merge`);
  if (typeof cell.estimate !== "number") fail(`${where}: no estimate (mark it suppressed instead)`);
  else if (!(typeof cell.lower === "number" && typeof cell.upper === "number" && cell.lower <= cell.estimate && cell.estimate <= cell.upper)) fail(`${where}: the estimate needs its 95% interval around it`);
}

function checkDimension(dim, entry, min, fail) {
  if (!entry) return fail(`${dim.id}: missing; report it, or say why it was not recorded`);
  if (entry.notRecorded !== undefined) {
    if (typeof entry.notRecorded !== "string" || !entry.notRecorded.trim()) fail(`${dim.id}: notRecorded needs a reason`);
    return;
  }
  const cells = entry.cells;
  if (!Array.isArray(cells) || !cells.length) return fail(`${dim.id}: no cells`);
  for (const c of cells) checkCell(c, dim, min, fail);
  const hidden = cells.filter((c) => c.suppressed).length;
  if (hidden === 1 && entry.totalPeople != null) fail(`${dim.id}: one suppressed cell and a published total: its count follows by subtraction; withhold the total or suppress a second cell`);
}

/** Every problem with a report's subgroup table, as strings; empty when it passes. */
export function checkSubgroupReport(report, list = SUBGROUP_LIST) {
  const out = [];
  const fail = (m) => {
    out.push(m);
  };
  if (!report || typeof report !== "object") return ["no report object"];
  if (report.countUnit !== "people") fail(`countUnit is "${report.countUnit}"; cells count distinct people`);
  const dims = report.dimensions || {};
  for (const dim of list.dimensions) checkDimension(dim, dims[dim.id], list.minCellPeople, fail);
  for (const id of Object.keys(dims)) if (!list.dimensions.some((d) => d.id === id)) fail(`${id}: not in the subgroup list (add it there first, for every report)`);
  return out;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const errors = checkSubgroupReport(JSON.parse(readFileSync(process.argv[2], "utf8")));
  for (const e of errors) console.log(`FAIL ${e}`);
  console.log(errors.length ? `${errors.length} problem(s)` : "PASS");
  process.exitCode = errors.length ? 1 : 0;
}
