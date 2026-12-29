// Synthetic GOLD controls in a real browser. No network, login, or student records.
// Requires Playwright on NODE_PATH; optionally set CHROME_PATH for installed Chrome.
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const {chromium} = require('playwright');
const injected = fs.readFileSync(path.join(__dirname, 'injected.js'), 'utf8').replace(/^export /gm, '');
let passed = 0;
function check(value, label) { assert.ok(value, label); passed++; }
const fixture = `<!doctype html><html><body>
  <select id="pageContent_availableMajorsList">
    <option value="LS" selected>Applied Mathematics</option><option value="ENGR">Engineering</option>
  </select>
  <select id="pageContent_availableAuditsList"><option value="MATH-BS">BS - Applied Mathematics</option></select>
  <input type="checkbox" id="pageContent_DegreeAuditWipCheckBox">
  <button id="pageContent_runAuditBtn">Run This Progress Check</button>
  <div class="RadAjaxLoadingPanel" style="display:none">Loading selections</div>
  <div id="pageContent_processingAuditPanel" style="display:none">Running</div>
  <div id="pageContent_pageContent_DA_GridPlaceHolderRadGrid">Old mathematics result</div>
  <p id="unrelated">Unrelated content</p>
</body></html>`;
(async () => {
  const browser = await chromium.launch({headless: true, ...(process.env.CHROME_PATH ? {executablePath: process.env.CHROME_PATH} : {})});
  try {
    const page = await browser.newPage();
    await page.route('**/*', route => route.abort());
    await page.setContent(fixture);
    await page.addScriptTag({content: injected});
    await page.evaluate(() => {
      window.checkboxClicks = 0;
      window.runs = [];
      document.querySelector('#pageContent_DegreeAuditWipCheckBox').addEventListener('click', () => window.checkboxClicks++);
      document.querySelector('#pageContent_availableMajorsList').addEventListener('change', () => {
        const audit = document.querySelector('#pageContent_availableAuditsList');
        audit.disabled = true;
        document.querySelector('.RadAjaxLoadingPanel').style.display = 'block';
        setTimeout(() => {
          audit.innerHTML = '<option value="">Choose a check</option><option value="CMPSC-BS">BS - Computer Science</option><option value="CMPSC-BA">BA - Computer Science</option>';
          audit.disabled = false;
          document.querySelector('.RadAjaxLoadingPanel').style.display = 'none';
        }, 200);
      });
      document.querySelector('#pageContent_runAuditBtn').addEventListener('click', () => {
        window.runs.push({area: document.querySelector('#pageContent_availableMajorsList').value,
          audit: document.querySelector('#pageContent_availableAuditsList').value,
          checked: document.querySelector('#pageContent_DegreeAuditWipCheckBox').checked});
        document.querySelector('#pageContent_processingAuditPanel').style.display = 'block';
        setTimeout(() => {
          document.querySelector('#pageContent_pageContent_DA_GridPlaceHolderRadGrid').innerHTML = '<p>Fresh computer science result</p>';
          // GOLD can reset both controls even though the returned audit is correct.
          document.querySelector('#pageContent_availableMajorsList').value = 'LS';
          document.querySelector('#pageContent_availableAuditsList').innerHTML = '<option value="MATH-BS">BS - Applied Mathematics</option>';
          document.querySelector('#pageContent_processingAuditPanel').style.display = 'none';
        }, 200);
      });
    });
    const original = await page.evaluate(() => auditSelectionState());
    check(original.majorArea.value === 'LS' && original.audit.value === 'MATH-BS', 'read both independently selected fields');
    check((await page.evaluate(() => chooseAuditOption('major_area', {label: ' engineering '}))).changed, 'label selects first dropdown without guessing a value');
    check(!(await page.evaluate(() => auditSelectionState())).ready, 'asynchronous dropdown reload is not ready');
    await page.waitForFunction(() => auditSelectionState().ready);
    check((await page.evaluate(() => auditSelectionState())).signature !== original.signature, 'dependent dropdown changes its readiness signature');
    check((await page.evaluate(() => chooseAuditOption('audit', {label: 'bs  -  computer science'}))).matched, 'second dropdown matches normalized exact label');
    check(!(await page.evaluate(() => chooseAuditOption('audit', {value: 'MISSING', label: 'BS - Computer Science'}))).matched, 'missing saved value does not silently select a different option');
    check(!(await page.evaluate(() => chooseAuditOption('audit', {value: ''}))).matched, 'placeholder cannot be selected as a major');
    check(!(await page.evaluate(() => chooseAuditOption('unknown', {value: 'CMPSC-BS'}))).matched, 'unknown dropdown kind is rejected');
    await page.evaluate(() => {
      document.querySelector('#pageContent_availableAuditsList').insertAdjacentHTML('beforeend', '<option value="OTHER-CS">BS - Computer Science</option>');
    });
    check(!(await page.evaluate(() => chooseAuditOption('audit', {label: 'BS - Computer Science'}))).matched, 'ambiguous labels are rejected');
    check((await page.evaluate(() => chooseAuditOption('audit', {value: 'CMPSC-BS'}))).matched, 'saved value distinguishes duplicate labels');
    check(!(await page.evaluate(() => clickRunAudit())).found, 'unchecked in-progress courses blocks running');
    check((await page.evaluate(() => ensureInProgressChecked())).checked, 'in-progress checkbox is checked');
    await page.evaluate(() => ensureInProgressChecked());
    check(await page.evaluate(() => window.checkboxClicks === 1), 'already checked input is never toggled off');
    await page.evaluate(() => {document.querySelector('#pageContent_DegreeAuditWipCheckBox').disabled = true;});
    check(!(await page.evaluate(() => clickRunAudit())).found, 'disabled checkbox cannot silently omit in-progress courses from submission');
    await page.evaluate(() => {document.querySelector('#pageContent_DegreeAuditWipCheckBox').disabled = false;});
    await page.evaluate(() => markDocument('run-1', true));
    check(!(await page.evaluate(() => auditReadyState('run-1'))).freshResults, 'existing audit is marked stale before run');
    check((await page.evaluate(() => clickRunAudit())).found, 'audit starts after selecting both fields and checking in-progress');
    check((await page.evaluate(() => auditReadyState('run-1'))).running, 'running indicator remains visible before new result');
    await page.waitForFunction(() => auditReadyState('run-1').freshResults && !auditReadyState('run-1').running);
    const run = await page.evaluate(() => window.runs[0]);
    check(run.area === 'ENGR' && run.audit === 'CMPSC-BS' && run.checked, 'run uses the exact requested pair with in-progress included');
    check((await page.evaluate(() => auditSelectionState())).audit.value === 'MATH-BS',
      'synthetic GOLD resets its dropdowns while retaining the requested computer science output');
    check((await page.evaluate(() => capturePage())).includes('Fresh computer science result'), 'capture contains fresh audit output');
    await page.evaluate(() => markDocument('run-2', true));
    await page.evaluate(() => {document.querySelector('#unrelated').textContent = 'Changed outside the audit';});
    check(!(await page.evaluate(() => auditReadyState('run-2'))).freshResults, 'unrelated DOM mutation does not make an old audit fresh');
    await page.evaluate(() => {
      document.querySelector('#pageContent_pageContent_DA_GridPlaceHolderRadGrid').outerHTML = '<div id="pageContent_pageContent_DA_GridPlaceHolderRadGrid">Replacement grid</div>';
    });
    check((await page.evaluate(() => auditReadyState('run-2'))).freshResults, 'replacement grid is recognized as a fresh result');
    await page.evaluate(() => {document.querySelector('#pageContent_pageContent_DA_GridPlaceHolderRadGrid').remove(); markDocument('run-3', true);});
    await page.evaluate(() => {document.body.insertAdjacentHTML('beforeend', '<div id="pageContent_pageContent_DA_GridPlaceHolderRadGrid">First result</div>');});
    check((await page.evaluate(() => auditReadyState('run-3'))).freshResults, 'first result without a previous grid is accepted');
    check(!(await page.evaluate(() => capturePage())).includes('data-ucsbplat-audit-run'), 'capture omits freshness markers');
    const websiteController = path.join(__dirname, '../website/web/static/js/profile_sync.js');
    if (fs.existsSync(websiteController)) {
      await page.addScriptTag({content: fs.readFileSync(websiteController, 'utf8')
        .replace(/^import .*;\n/m, '').replace(/^export /gm, '')});
      await page.evaluate(() => {
        document.body.insertAdjacentHTML('beforeend', '<input data-gold-major-area required maxlength="200"><input data-gold-audit required maxlength="200">');
      });
      check(await page.evaluate(() => majorSelectionFrom(document.body) === null), 'website refuses empty initial major fields');
      await page.evaluate(() => {
        document.querySelector('[data-gold-major-area]').value = '  Applied Mathematics  ';
        document.querySelector('[data-gold-audit]').value = '  BS - Applied Mathematics  ';
      });
      const fields = await page.evaluate(() => majorSelectionFrom(document.body));
      check(fields.major_area.label === 'Applied Mathematics' && fields.audit.label === 'BS - Applied Mathematics',
        'website trims and collects the two initial dropdown labels independently');
    }
    await page.goto('about:blank');
    await page.setContent(fixture);
    await page.addScriptTag({content: injected});
    check(!(await page.evaluate(() => documentState('previous-document'))).marked
      && (await page.evaluate(() => auditReadyState('previous-document'))).freshResults,
      'full document navigation also recognizes the new audit as fresh');
    for (const prefix of ['ctl00_pageContent_', 'pageContent_']) {
      await page.setContent(`<select id="${prefix}quarterDropDown"><option selected>Fall 2026</option><option>Spring 2027</option></select>`);
      await page.addScriptTag({content: injected});
      check(!(await page.evaluate(() => scheduleState())).ready, 'quarter dropdown alone does not mean schedule has loaded');
      await page.evaluate(prefix => {
        const grid = document.createElement('div'); grid.id = prefix + 'ScheduleGrid'; document.body.append(grid);
        document.querySelector('select').selectedIndex = 1;
      }, prefix);
      check((await page.evaluate(() => scheduleState())).ready, 'loaded schedule accepts either GOLD control ID format');
      const captured = await page.evaluate(() => new DOMParser().parseFromString(capturePage(), 'text/html').querySelector('option[selected]').textContent);
      check(captured === 'Spring 2027', 'captured HTML preserves the live quarter selection instead of the initial default');
      await page.evaluate(prefix => {
        document.getElementById(prefix + 'ScheduleGrid').remove();
        const units = document.createElement('span'); units.id = prefix + 'totalUnitsScheduleWaitlistLabel'; units.textContent = '0 Units'; document.body.append(units);
      }, prefix);
      check((await page.evaluate(() => scheduleState())).ready, 'explicit zero-unit schedule is a valid empty capture');
    }
    const quarterFixture = `<select id="pageContent_quarterDropDown">
      <option value="20264" selected>Fall 2026</option><option value="20271">Winter 2027</option>
      <option value="20272">Spring 2027</option><option disabled value="20273">Summer 2027</option>
      <option value="20274">Fall 2027</option></select>
      <div id="pageContent_ScheduleGrid"><div class="scheduleItem">
      <p class="courseTitle">MATH 108B - Old class</p>
      <div class="col-lg-info-first"><div class="col-sm-3 col-xs-4">31765</div>
      <div class="col-sm-4 col-xs-4">4 Units</div></div></div></div>
      <span id="pageContent_totalUnitsScheduleWaitlistLabel">4 Units</span>`;
    await page.setContent(quarterFixture);
    await page.addScriptTag({content: injected});
    const offered = await page.evaluate(() => scheduleQuarterOptions());
    check(offered.ready && offered.options.join(',') === 'Fall 2026,Winter 2027,Spring 2027,Fall 2027',
      'quarter discovery lists enabled options across the year boundary');
    check(!(await page.evaluate(() => selectScheduleQuarter('SUMMER 2027', 'unavailable'))).matched,
      'disabled quarter leaves the existing schedule untouched');
    check((await page.evaluate(() => selectScheduleQuarter('FALL 2026', 'already'))).changed === false,
      'already-selected quarter needs no postback');
    check((await page.evaluate(() => selectScheduleQuarter('WINTER 2027', 'winter'))).changed,
      'extension selects an offered target by label');
    check(await page.evaluate(() => !scheduleQuarterResponse('winter') && capturePage('WINTER 2027', 'winter') === null),
      'a new select value alone cannot capture the old grid');
    await page.evaluate(() => {
      const course = document.querySelector('.scheduleItem');
      course.insertAdjacentHTML('beforeend', '<span hidden>Updating schedule</span><div>Loading courses…</div>');
      course.querySelector('.courseTitle').insertAdjacentHTML('afterbegin', '<span style="display:none">ENGL 10 - Loading </span>');
      course.querySelector('.col-lg-info-first').insertAdjacentHTML('afterbegin', '<div>99999</div>');
    });
    check(await page.evaluate(() => !scheduleQuarterResponse('winter') && capturePage('WINTER 2027', 'winter') === null),
      'hidden and visible status changes in the old course do not verify a new schedule');
    await page.evaluate(() => document.querySelector('[id$="totalUnitsScheduleWaitlistLabel"]').textContent = '8 Units');
    check(await page.evaluate(() => !scheduleQuarterResponse('winter')), 'a total update cannot certify a stale course grid');
    await page.evaluate(() => document.querySelector('#pageContent_ScheduleGrid').replaceChildren());
    check(await page.evaluate(() => !scheduleQuarterResponse('winter')), 'an empty grid does not verify a nonzero schedule');
    await page.evaluate(() => {
      document.querySelector('#pageContent_ScheduleGrid').innerHTML = '<div class="scheduleItem">'
        + '<p class="courseTitle">MATH 108B - Old class</p>'
        + '<div class="col-lg-info-first"><div class="col-sm-3 col-xs-4">31765</div>'
        + '<div class="col-sm-4 col-xs-4">4 Units</div></div></div>';
    });
    check(await page.evaluate(() => !scheduleQuarterResponse('winter')), 'temporarily removing the old grid does not certify its return');
    await page.evaluate(() => document.querySelector('.courseTitle').textContent = 'WRIT 50 - Winter class');
    check(await page.evaluate(() => !scheduleQuarterResponse('winter')), 'a refreshed course under a mismatched total is still loading');
    await page.evaluate(() => document.querySelector('[id$="totalUnitsScheduleWaitlistLabel"]').textContent = '4 Units');
    const winterCapture = await page.evaluate(() => capturePage('WINTER 2027', 'winter'));
    check(winterCapture?.includes('WRIT 50') && !winterCapture.includes('MATH 108B'),
      'the updated schedule is captured after the in-place response');
    check(await page.evaluate(() => capturePage('SPRING 2027') === null), 'capture rechecks the selected target');
    await page.evaluate(() => {
      document.querySelector('select').insertAdjacentHTML('beforeend', '<option value="summer-new">Summer 2027</option>');
      selectScheduleQuarter('SUMMER 2027', 'summer');
      document.querySelector('#pageContent_ScheduleGrid').remove();
      document.querySelector('[id$="totalUnitsScheduleWaitlistLabel"]').textContent = '0 Units';
    });
    check(await page.evaluate(() => scheduleQuarterResponse('summer') && capturePage('SUMMER 2027', 'summer') !== null),
      'an offered summer quarter can complete with a fresh explicit empty result');
    await page.setContent(`<select id="pageContent_quarterDropDown"><option value="old" selected>Fall 2026</option><option value="new">Winter 2027</option></select>
      <div id="pageContent_ScheduleGrid"></div><span id="pageContent_totalUnitsScheduleWaitlistLabel">0 Units</span>`);
    await page.addScriptTag({content: injected});
    await page.evaluate(() => selectScheduleQuarter('WINTER 2027', 'empty-to-empty'));
    check(await page.evaluate(() => !scheduleQuarterResponse('empty-to-empty')),
      'changing between empty quarters keeps the previous zero schedule blocked');
    await page.evaluate(() => document.body.insertAdjacentHTML('beforeend', '<span>Unrelated update</span>'));
    check(await page.evaluate(() => !scheduleQuarterResponse('empty-to-empty')),
      'an unrelated cosmetic mutation cannot verify an empty schedule');
    await page.evaluate(() => {
      const grid = document.querySelector('#pageContent_ScheduleGrid');
      grid.replaceWith(grid.cloneNode(true));
      document.querySelector('#pageContent_totalUnitsScheduleWaitlistLabel').textContent = '0 Units';
    });
    check(await page.evaluate(() => scheduleQuarterResponse('empty-to-empty')
      && capturePage('WINTER 2027', 'empty-to-empty') !== null),
      'a replaced empty grid and refreshed zero total complete empty-to-empty quarter selection');
    await page.evaluate(() => document.querySelector('select').insertAdjacentHTML('beforeend', '<option value="dup">Winter 2027</option>'));
    check(!(await page.evaluate(() => selectScheduleQuarter('WINTER 2027', 'duplicate'))).matched,
      'duplicate target labels are ambiguous');
    await page.goto('about:blank');
    await page.setContent(quarterFixture.replace('value="20264" selected','value="20264"').replace('value="20272"', 'value="20272" selected'));
    await page.addScriptTag({content: injected});
    check(await page.evaluate(() => scheduleQuarterResponse('previous-document') && capturePage('SPRING 2027', 'previous-document') !== null),
      'a new document can return the requested quarter even when its course text matches');
    await page.evaluate(() => {
      const grid = document.querySelector('#pageContent_ScheduleGrid');
      const first = grid.querySelector('.scheduleItem');
      grid.insertAdjacentHTML('beforeend', '<div class="scheduleItem"><p class="courseTitle">ENGL 10 - Other class</p>'
        + '<div class="col-lg-info-first"><div class="col-sm-4 col-xs-4">4 Units</div></div></div>');
      document.querySelector('[id$="totalUnitsScheduleWaitlistLabel"]').textContent = '8 Units';
      selectScheduleQuarter('WINTER 2027', 'subset');
      first.remove();
    });
    check(await page.evaluate(() => !scheduleQuarterResponse('subset')), 'dropping an old enrollment alone does not verify a response');
    await page.setContent(quarterFixture);
    await page.addScriptTag({content: injected});
    await page.evaluate(() => {
      selectScheduleQuarter('WINTER 2027', 'same-course');
      document.querySelector('.col-lg-info-first div').textContent = '41987';
    });
    check(await page.evaluate(() => scheduleQuarterResponse('same-course')), 'a new enrolled section verifies a response for the same course');
    await page.setContent(quarterFixture);
    await page.addScriptTag({content: injected});
    await page.evaluate(() => document.querySelector('.courseTitle').remove());
    check((await page.evaluate(() => selectScheduleQuarter('WINTER 2027', 'initially-loading'))).waiting,
      'changing the quarter waits for the starting page to return recognizable schedule data');
    await page.setContent(quarterFixture);
    await page.addScriptTag({content: injected});
    await page.evaluate(() => {
      const grid = document.querySelector('#pageContent_ScheduleGrid');
      grid.insertAdjacentHTML('beforeend', '<div class="scheduleItem"><p class="courseTitle">WRIT 50 - Old writing class</p>'
        + '<div class="col-lg-info-first"><div class="col-sm-4 col-xs-4">4 Units</div></div></div>');
      document.querySelector('[id$="totalUnitsScheduleWaitlistLabel"]').textContent = '8 Units';
      selectScheduleQuarter('WINTER 2027', 'mixed');
      grid.querySelector('.courseTitle').textContent = 'MATH 108C - New math class';
    });
    check(await page.evaluate(() => !scheduleQuarterResponse('mixed') && capturePage('WINTER 2027', 'mixed') === null),
      'replacing only one old course in place does not verify the target');
    await page.evaluate(() => {
      const grid = document.querySelector('#pageContent_ScheduleGrid');
      grid.replaceWith(grid.cloneNode(true));
    });
    check(await page.evaluate(() => !scheduleQuarterResponse('mixed') && capturePage('WINTER 2027', 'mixed') === null),
      'a replacement grid with a copied old enrollment remains stale');
    await page.evaluate(() => {
      const titles = document.querySelectorAll('#pageContent_ScheduleGrid .courseTitle');
      titles[1].textContent = 'WRIT 105 - New writing class';
    });
    check(await page.evaluate(() => {
      const capture = capturePage('WINTER 2027', 'mixed');
      return scheduleQuarterResponse('mixed') && capture?.includes('WRIT 105') && !capture.includes('WRIT 50');
    }), 'a complete changed enrollment set with a reconciled total can be captured');
    console.log(`${passed} real-browser GOLD control checks passed`);
  } finally {
    await browser.close();
  }
})().catch(error => {console.error(error); process.exitCode = 1;});
