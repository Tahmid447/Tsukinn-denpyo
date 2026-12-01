const test = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const vm = require("node:vm");
const { parseHTML } = require("linkedom");
const Core = require("../commute-core.js");
const html = readFileSync(require.resolve("../index.html"), "utf8");
const source = readFileSync(require.resolve("../app.js"), "utf8");
function setup(mode = "personal", storage = new Map()) {
  const dom = parseHTML(html);
  const document = dom.document;
  dom.Element.prototype.scrollIntoView = function () {};
  Object.defineProperty(dom.HTMLInputElement.prototype, "validity", { configurable: true, get() { return { valid: this.type !== "number" || this.value === "" || /^\d+$/.test(this.value) }; } });
  document.querySelectorAll("dialog").forEach(dialog => { dialog.showModal = () => dialog.setAttribute("open", ""); dialog.close = () => dialog.removeAttribute("open"); });
  const location = { href: `https://example.invalid/?mode=${mode}`, search: `?mode=${mode}`, pathname: "/" };
  const window = { document, CommuteCore: Core, COMMUTE_SAMPLE_DATA: JSON.parse(readFileSync(require.resolve("../sample-data.json"))), location, setTimeout: () => 0, clearTimeout: () => {}, addEventListener: () => {}, print: () => {}, confirm: () => true };
  const context = vm.createContext({ window, document, Event: dom.Event, console, Date, Intl, Math, URL, URLSearchParams, structuredClone, requestAnimationFrame: callback => callback(), history: { pushState: (_state, _title, url) => { location.href = String(url); location.search = new URL(url).search; } }, localStorage: { getItem: key => storage.get(key) || null, setItem: (key, value) => storage.set(key, value), removeItem: key => storage.delete(key) } });
  vm.runInContext(source, context);
  const run = script => vm.runInContext(script, context);
  const input = (selector, value) => { const element = document.querySelector(selector); element.value = value; element.dispatchEvent(new dom.Event("input", { bubbles: true })); };
  const click = id => document.getElementById(id).click();
  return { document, storage, run, input, click };
}
test("personal blank initial two people; 6/7 count input updates A and father stays blank", () => {
  const app = setup(); assert.equal(app.run("state.people.length"), 2);
  assert.ok(app.run("state.people.every(p => !p.name && !p.employeeCode && !p.address && !p.entries.length)"));
  app.input('[data-count-field="firstHalf"]', "6"); app.input('[data-count-field="secondHalf"]', "7");
  assert.match(app.document.getElementById("chatgptPromptA").textContent, /本人：前半（1〜15日）6／後半（16〜末日）7/);
  assert.match(app.document.getElementById("chatgptPromptA").textContent, /父：前半（1〜15日）未入力/);
  assert.equal(app.run("state.people[0].entries.length"), 0);
});
test("general blank one person and add another; no personal-storage fallback", () => {
  const storage = new Map([["tahmid-commute-studio-v2", JSON.stringify({ people: [{ name: "非公開テスト", employeeCode: "000010" }] })]]);
  const app = setup("general", storage); assert.equal(app.run("state.people.length"), 1); assert.equal(app.run("state.people[0].name"), "");
  app.click("loadLocalBtn"); assert.equal(app.run("state.people[0].name"), "");
  app.click("addPersonBtn"); assert.equal(app.run("state.people.length"), 2);
});
test("mode switch keeps independent drafts and counts", () => {
  const app = setup(); app.input("#employeeName", "架空本人"); app.input('[data-count-field="firstHalf"]', "6");
  app.click("saveLocalBtn"); app.click("generalModeBtn"); assert.equal(app.run("state.people.length"), 1); assert.equal(app.run("state.people[0].name"), "");
  app.input("#employeeName", "架空一般"); app.click("saveLocalBtn"); app.click("personalModeBtn");
  assert.equal(app.run("state.people[0].name"), "架空本人"); assert.equal(app.run("state.workflow.counts[state.people[0].id].firstHalf"), 6);
  assert.ok(app.storage.has("tahmid-commute-studio-v3-general")); assert.ok(app.storage.has("tahmid-commute-studio-v3-personal"));
});
test("old JSON import/export preserves fields, leading zero, dates, stamp and fares", () => {
  const app = setup(); app.run("applyImportedState(sampleState, 'fictional JSON')");
  const exported = JSON.parse(app.run("JSON.stringify(exportState())"));
  const restored = JSON.parse(app.run("JSON.stringify(normalizeData(exportState()))"));
  assert.equal(exported.people[0].employeeCode, "000001"); assert.equal(restored.people[0].entries[0].roundTripFare, exported.people[0].entries[0].roundTripFare);
  assert.equal(restored.people[0].entries[0].nearestStation, exported.people[0].entries[0].nearestStation);
  assert.equal(restored.workflow.userApproved, false);
  assert.equal(app.run("normalizeEntry({date:'2099-09-09'}).date"), "2099-09-09");
  assert.equal(app.run("normalizeEntry({date:'9月9日'}).date"), "9/9");
  assert.equal(app.run("normalizeData({document:{employee_name:'架空利用者', employee_code:'000010',target_date:{year:81,month:9}},rows:[{date:'9/9',site:'架空現場',amount:400}]}).people[0].employeeCode"), "000010");
});
test("metadata survives JSON export; unresolved data cannot be approved or printed", () => {
  const app = setup(); app.run("applyImportedState(sampleState, 'fixture'); state.people[0].entries[0].status = 'needs_confirmation'; render()");
  assert.equal(JSON.parse(app.run("JSON.stringify(exportState())")).people[0].entries[0].status, "needs_confirmation");
  app.document.getElementById("reviewApproved").checked = true;
  app.document.getElementById("reviewApproved").dispatchEvent(new (parseHTML("").Event)("change", { bubbles: true }));
  assert.equal(app.run("state.workflow.userApproved"), false);
  assert.equal(app.run("validatePeople([activePerson()], false).ok"), false);
});
test("CSV roundtrip retains old fields and optional unresolved metadata and counts", () => {
  const app = setup(); app.run("applyImportedState(sampleState,'fixture'); state.people[0].entries[0].status='needs_confirmation'; state.workflow.counts[state.people[0].id]={firstHalf:6, secondHalf:7}");
  const restored = JSON.parse(app.run("JSON.stringify(stateFromCsv(exportCsv()))"));
  assert.equal(restored.people.length, 2); assert.equal(restored.people[0].employeeCode, "000001");
  assert.equal(restored.people[0].entries[0].status, "needs_confirmation");
  assert.equal(restored.people[0].entries[0].roundTripFare, app.run("state.people[0].entries[0].roundTripFare"));
  assert.equal(restored.workflow.counts[restored.people[0].id].firstHalf, 6);
  assert.equal(restored.workflow.userApproved, false);
});
test("excluded entries stay editable but out of voucher and sums", () => {
  const app = setup(); app.run("applyImportedState(sampleState,'fixture'); state.people[0].entries[0].status='excluded'; render()");
  assert.equal(app.run("payableEntries(state.people[0]).length"), app.run("state.people[0].entries.length - 1"));
  assert.equal(app.run("Core.reconcileWorkCounts(state)[0].halves.reduce((sum,h)=>sum+h.candidates,0)"), app.run("payableEntries(state.people[0]).filter(e=>['日勤','夜勤','研修'].includes(e.workType)).length"));
});
test("two company pages remain 15/17, stamp and six-digit cells survive", () => {
  const app = setup(); app.run("applyImportedState(sampleState,'fixture')");
  const preview = app.document.getElementById("previewPages"); assert.equal(preview.querySelectorAll(".voucher-page").length, 2);
  assert.ok(preview.querySelector(".approval-grid")); assert.ok(preview.querySelector(".amount-digits")); assert.ok(preview.querySelector(".seal"));
});

// Only fictional data. JSON 2.0 without workflow metadata must remain importable.
function validationFixture(entries = [{}]) {
  return { appVersion: "2.0", documentType: "commute_slip", targetMonth: "2099-09", submissionDate: "2099-10-01", companyName: "架空警備",
    people: [{ id: "fixture-person", name: "架空利用者", employeeCode: "000010", address: "架空市", nearestStations: ["架空駅"], showDigitalHanko: false,
      entries: entries.map(values => ({ date: "9/9", workType: "日勤", clientName: "架空会社", siteName: "架空現場", route: "自宅 ↔ 架空現場", transport: "徒歩", oneWayFare: 0, roundTripFare: 0, fareType: "現金", ...values })) }] };
}
function importFixture(app, entries) {
  app.run(`applyImportedState(${JSON.stringify(validationFixture(entries))}, 'fictional fixture')`);
}
function check(app) { return JSON.parse(app.run("JSON.stringify(validatePeople(state.people, false))")); }
function approve(app) { app.click("approveReviewBtn"); assert.equal(app.run("state.workflow.userApproved"), true); }

test("walking zero fares survive JSON/CSV/save/print and need no warning confirmation; seal hidden is INFO", () => {
  const app = setup(); importFixture(app); approve(app);
  const result = check(app);
  assert.equal(result.ok, true);
  assert.equal(result.results.filter(r => ["error", "warning"].includes(r.level)).length, 0);
  assert.ok(result.results.some(r => r.level === "info" && /印鑑/.test(r.message)));
  const exported = JSON.parse(app.run("JSON.stringify(exportState())"));
  assert.equal(exported.appVersion, "2.0");
  assert.equal(exported.people[0].entries[0].oneWayFare, 0);
  assert.equal(exported.people[0].entries[0].roundTripFare, 0);
  assert.equal(app.run("stateFromCsv(exportCsv()).people[0].entries[0].roundTripFare"), 0);
  app.run("window.confirm=()=>{throw Error('unexpected warning dialog')}; window.print=()=>window.didPrint=true; window.setTimeout=(fn,ms)=>{if(ms===100)fn();return 0}");
  app.click("printAllBtn");
  assert.equal(app.run("window.didPrint"), true);
  assert.match(app.document.getElementById("printRoot").textContent, /0円×2/);
  assert.equal(app.document.getElementById("validationPanel").hidden, true);
  assert.equal(app.run("state.workflow.userApproved"), true);
  app.click("saveLocalBtn"); app.click("loadLocalBtn");
  assert.equal(app.run("state.workflow.userApproved"), true);
});

test("same-day independent shifts/sites/company business/medical rows are not duplicate warnings", () => {
  const app = setup();
  importFixture(app, [{}, { workType: "夜勤" }, { clientName: "架空別会社", siteName: "架空別現場" }, { workType: "会社用件" }, { workType: "健康診断", oneWayFare: 200, roundTripFare: 400 }]);
  approve(app);
  const result = check(app);
  assert.equal(result.ok, true);
  assert.equal(result.results.filter(r => ["error", "warning"].includes(r.level)).length, 0);
  assert.equal(app.run("Core.reconcileWorkCounts(state)[0].halves[0].candidates"), 3);
  assert.equal(app.run("payableEntries(state.people[0]).length"), 5);
});

test("actual duplicates use a composite key, including equivalent ISO/display dates, and require confirmation", () => {
  const app = setup(); importFixture(app, [{}, { date: "2099-09-09" }]); approve(app);
  const result = check(app);
  assert.equal(result.ok, true);
  assert.ok(result.results.some(r => r.level === "warning" && /重複登録/.test(r.message)));
  app.run("window.confirm=()=>{window.didConfirm=true;return false};window.print=()=>window.didPrint=true");
  app.click("printAllBtn");
  assert.equal(app.run("window.didConfirm"), true);
  assert.notEqual(app.run("window.didPrint"), true);
});

test("approval is explicit after import, persists on reload, and non-business presentation edits retain it", () => {
  const app = setup();
  const data = validationFixture(); data.workflow = { userApproved: true };
  app.run(`applyImportedState(${JSON.stringify(data)}, 'untrusted approval')`);
  assert.equal(app.run("state.workflow.userApproved"), false);
  assert.equal(check(app).ok, false);
  assert.equal(app.document.getElementById("goToApprovalBtn").hidden, false);
  approve(app);
  const restored = setup("personal", app.storage);
  assert.equal(restored.run("state.workflow.userApproved"), true);
  assert.equal(check(restored).ok, true);
  restored.input("#hankoName", "架空印");
  restored.input("#employeeNote", "参考メモ");
  assert.equal(restored.run("state.workflow.userApproved"), true);
  assert.equal(setup("personal", restored.storage).run("state.workflow.userApproved"), true);
  assert.equal(setup("general", restored.storage).run("state.workflow.userApproved"), false);
});

for (const change of ["state.people[0].name='架空変更名'", "state.people[0].entries[0].date='9/10'", "state.people[0].entries[0].clientName='架空変更会社'", "state.people[0].entries[0].route='別の架空区間'", "state.people[0].entries[0].roundTripFare=100"]) {
  test(`important data edit revokes persisted approval: ${change}`, () => {
    const app = setup(); importFixture(app); approve(app);
    app.run(`${change}; markEdited()`);
    assert.equal(app.run("state.workflow.userApproved"), false);
    assert.equal(setup("personal", app.storage).run("state.workflow.userApproved"), false);
    assert.equal(check(app).ok, false);
  });
}

for (const value of [null, "", " ", -1, 0.5, "abc", true, "Infinity", "1,,2", "1 2", 9007199254740992]) {
  test(`missing or malformed fare never becomes zero: ${JSON.stringify(value)}`, () => {
    const app = setup(); importFixture(app, [{ oneWayFare: value, roundTripFare: value }]);
    app.click("approveReviewBtn");
    assert.equal(app.run("state.workflow.userApproved"), false);
    const result = check(app);
    assert.equal(result.ok, false);
    assert.ok(result.results.some(r => r.level === "error" && /運賃|金額/.test(r.message)));
    assert.notEqual(app.run("state.people[0].entries[0].oneWayFare"), 0);
  });
}

test("absent fare fields stay missing; explicit round-trip zero is never inferred from one-way", () => {
  const app = setup();
  assert.equal(app.run("normalizeEntry({}).oneWayFare"), null);
  assert.equal(app.run("normalizeEntry({}).roundTripFare"), null);
  assert.equal(app.run("normalizeEntry({oneWayFare:200,roundTripFare:0}).roundTripFare"), 0);
  assert.equal(app.run("normalizeEntry({oneWayFare:'0',roundTripFare:'0'}).oneWayFare"), 0);
  assert.equal(app.run("normalizeEntry({oneWayFare:0}).roundTripFare"), null);
  assert.equal(app.run("normalizeEntry({oneWayFare:'￥1,000円'}).oneWayFare"), 1000);
});

test("clearing a fare input revokes approval and leaves it missing instead of zero", () => {
  const app = setup(); importFixture(app); approve(app);
  app.input('[data-field="oneWayFare"]', "");
  assert.equal(app.run("state.people[0].entries[0].oneWayFare"), null);
  assert.equal(app.run("state.people[0].entries[0].roundTripFare"), null);
  assert.equal(app.run("state.workflow.userApproved"), false);
  assert.equal(check(app).ok, false);
});
