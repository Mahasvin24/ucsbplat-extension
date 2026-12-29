// Functions in this file are serialized and injected into GOLD pages by
// chrome.scripting.executeScript, so each one must be fully self-contained.

export function markDocument(token, watchAudit = false) {
  document.documentElement.dataset.ucsbplatRun = token;
  if (watchAudit) {
    const grid = document.querySelector('#pageContent_pageContent_DA_GridPlaceHolderRadGrid');
    if (grid) {
      grid.dataset.ucsbplatAuditRun = token;
      // GOLD can update the existing grid through AJAX rather than replace the page.
      const observer = new MutationObserver(() => {
        delete grid.dataset.ucsbplatAuditRun;
        observer.disconnect();
      });
      observer.observe(grid, {childList: true, characterData: true, subtree: true});
    }
  }
}

export function documentState(token) {
  return {
    ready: document.readyState === "complete",
    marked: document.documentElement.dataset.ucsbplatRun === token,
    signIn: !!document.querySelector('input[type="password"], form[action*="/cas/login"]'),
  };
}

export function scheduleState() {
  const dropdown = document.querySelector('[id="ctl00_pageContent_quarterDropDown"], [id="pageContent_quarterDropDown"]');
  const grid = document.querySelector('[id="ctl00_pageContent_ScheduleGrid"], [id="pageContent_ScheduleGrid"]');
  const units = document.querySelector('[id="ctl00_pageContent_totalUnitsScheduleWaitlistLabel"], [id="pageContent_totalUnitsScheduleWaitlistLabel"]');
  const busy = Array.from(document.querySelectorAll('.raDiv, .RadAjaxLoadingPanel, [aria-busy="true"]'))
    .some(element => element.getClientRects().length > 0);
  return {
    found: !!dropdown,
    signIn: !!document.querySelector('input[type="password"], form[action*="/cas/login"]'),
    ready: document.readyState === 'complete' && !!dropdown?.selectedOptions[0]
      && !busy && (!!grid || /^0(?:\.0+)?(?:\s|$)/.test(units?.textContent.trim() || '')),
    quarter: dropdown?.selectedOptions[0]?.textContent.trim() || null,
  };
}

export function scheduleQuarterOptions() {
  const dropdown = document.querySelector('#ctl00_pageContent_quarterDropDown, #pageContent_quarterDropDown');
  const options = Array.from(dropdown?.options || [])
    .filter(option => option.value.trim() && !option.matches(':disabled') && option.label.length <= 80)
    .map(option => option.label.trim());
  return {ready: document.readyState === 'complete' && !!dropdown && !dropdown.disabled, options};
}

export function selectScheduleQuarter(target, token) {
  const dropdown = document.querySelector('#ctl00_pageContent_quarterDropDown, #pageContent_quarterDropDown');
  if (!dropdown || dropdown.disabled) return {matched: false};
  const matches = Array.from(dropdown.options).filter(option => option.value.trim() && !option.matches(':disabled')
    && option.label.trim().replace(/\s+/g, ' ').toUpperCase() === target);
  if (matches.length !== 1) return {matched: false};
  const [option] = matches;
  if (option.selected) return {matched: true, changed: false};

  // Changing the selector is synchronous. The schedule is still for the previous
  // quarter until GOLD posts back or returns a recognizable enrollment change.
  const gridSelector = '#ctl00_pageContent_ScheduleGrid, #pageContent_ScheduleGrid';
  const rows = () => Array.from(document.querySelector(gridSelector)?.querySelectorAll('.scheduleItem') || []);
  const visibleText = element => {
    if (!element || !element.getClientRects().length) return '';
    const text = [];
    const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const parent = node.parentElement;
      if (parent.closest('[hidden], [aria-hidden="true"], .raDiv, .RadAjaxLoadingPanel, [role="status"], script, style')
          || !parent.getClientRects().length || getComputedStyle(parent).visibility !== 'visible') continue;
      text.push(node.textContent);
    }
    return text.join('').trim().replace(/\s+/g, ' ');
  };
  const readUnits = element => {
    const match = visibleText(element).match(/^(\d+(?:\.\d+)?)(?: units?)?$/i);
    return match ? Number(match[1]) : null;
  };
  const enrollment = row => {
    const heading = row.querySelector('.courseTitle');
    const title = visibleText(heading?.querySelector('[id$="CourseHeadingLabel"]') || heading);
    const acronym = title.match(/^([A-Z][A-Z& ]* \d{1,4}[A-Z]*) +- /i)?.[1]?.toUpperCase();
    const code = visibleText(row.querySelector('.col-lg-info-first .col-sm-3.col-xs-4'));
    const units = readUnits(row.querySelector('.col-lg-info-first .col-sm-4.col-xs-4'));
    return acronym ? {acronym, code: /^\d{5}$/.test(code) ? code : null, units} : null;
  };
  const complete = enrollments => {
    const total = readUnits(document.querySelector('#ctl00_pageContent_totalUnitsScheduleLabel, #pageContent_totalUnitsScheduleLabel')
      || document.querySelector('#ctl00_pageContent_totalUnitsScheduleWaitlistLabel, #pageContent_totalUnitsScheduleWaitlistLabel'));
    if (total === null || enrollments.some(row => row?.units == null)) return false;
    const rowUnits = enrollments.reduce((sum, row) => sum + row.units, 0);
    return Math.abs(rowUnits - total) < 0.000001;
  };
  const oldEnrollments = rows().map(enrollment);
  const oldComplete = complete(oldEnrollments);
  if (oldEnrollments.some(row => !row) || (!oldEnrollments.length && !oldComplete)) {
    return {matched: true, waiting: true};
  }
  const root = document.documentElement;
  const oldGrid = document.querySelector(gridSelector);
  const oldTotal = document.querySelector('#ctl00_pageContent_totalUnitsScheduleLabel, #pageContent_totalUnitsScheduleLabel')
    || document.querySelector('#ctl00_pageContent_totalUnitsScheduleWaitlistLabel, #pageContent_totalUnitsScheduleWaitlistLabel');
  root.dataset.ucsbplatScheduleRun = token;
  const observer = new MutationObserver(records => {
    if (!oldEnrollments.length && oldComplete) {
      const currentTotal = document.querySelector('#ctl00_pageContent_totalUnitsScheduleLabel, #pageContent_totalUnitsScheduleLabel')
        || document.querySelector('#ctl00_pageContent_totalUnitsScheduleWaitlistLabel, #pageContent_totalUnitsScheduleWaitlistLabel');
      const emptyTotalUpdated = records.some(record => record.target === oldTotal || record.target === currentTotal
        || (record.type === 'childList' && (record.addedNodes.length || record.removedNodes.length)
          && (record.target === oldTotal?.parentElement || record.target === currentTotal?.parentElement)));
      const currentGrid = document.querySelector(gridSelector);
      const gridReplaced = currentGrid && currentGrid !== oldGrid && records.some(record => record.type === 'childList'
        && (Array.from(record.removedNodes).includes(oldGrid) || Array.from(record.addedNodes).includes(currentGrid)));
      if (gridReplaced && !rows().length && readUnits(currentTotal) === 0 && emptyTotalUpdated) {
        delete root.dataset.ucsbplatScheduleRun;
        return;
      }
    }
    const enrollments = rows().map(enrollment);
    const completeResponse = oldComplete && complete(enrollments);
    // Even a newly inserted grid can contain copied rows from the old term. An
    // in-place response needs evidence for every enrollment and the reported total.
    const replaced = completeResponse && enrollments.length > 0 && enrollments.every(({acronym, code}) => {
      const previous = oldEnrollments.filter(enrolled => enrolled.acronym === acronym);
      return !previous.length || (code && previous.every(enrolled => enrolled.code && enrolled.code !== code));
    });
    const becameEmpty = completeResponse && enrollments.length === 0 && oldEnrollments.length > 0;
    if (replaced || becameEmpty) {
      delete root.dataset.ucsbplatScheduleRun;
    } else {
      root.dataset.ucsbplatScheduleRun = token;
    }
  });
  observer.observe(root, {childList: true, characterData: true, subtree: true, attributes: true,
    attributeFilter: ['hidden', 'aria-hidden', 'style', 'class']});
  setTimeout(() => observer.disconnect(), 30_000);
  option.selected = true;
  dropdown.dispatchEvent(new Event('change', {bubbles: true}));
  return {matched: true, changed: true};
}

export function scheduleQuarterResponse(token) {
  const grid = document.querySelector('#ctl00_pageContent_ScheduleGrid, #pageContent_ScheduleGrid');
  const enrolledUnits = document.querySelector('#ctl00_pageContent_totalUnitsScheduleLabel, #pageContent_totalUnitsScheduleLabel');
  const combinedUnits = document.querySelector('#ctl00_pageContent_totalUnitsScheduleWaitlistLabel, #pageContent_totalUnitsScheduleWaitlistLabel');
  const units = (enrolledUnits || combinedUnits)?.textContent.trim() || '';
  return document.documentElement.dataset.ucsbplatScheduleRun !== token
    && (!!grid?.querySelector('.scheduleItem') || /^0(?:\.0+)?(?:\s|$)/.test(units));
}

export function dismissWelcomeLetter() {
  const button = document.querySelector("#pageContent_btnDeanLetterConfirm");
  if (!button || button.offsetParent === null) return { clicked: false };
  button.click();
  return { clicked: true };
}

export function ensureInProgressChecked() {
  const checkbox = document.querySelector("#pageContent_DegreeAuditWipCheckBox");
  if (!checkbox || checkbox.disabled) return { found: false };
  if (!checkbox.checked) checkbox.click();
  return { found: true, checked: checkbox.checked };
}

export function auditSelectionState() {
  function selectedOption(selector) {
    const select = document.querySelector(selector);
    const option = select?.selectedOptions?.[0];
    return {
      found: !!select,
      value: option?.value?.trim() || null,
      label: option?.textContent?.trim() || null,
      disabled: !!select?.disabled || !!option?.disabled,
    };
  }

  const majorArea = selectedOption("#pageContent_availableMajorsList");
  const audit = selectedOption("#pageContent_availableAuditsList");
  return {
    found: majorArea.found && audit.found,
    majorArea,
    audit,
    ready: document.readyState === 'complete' && majorArea.found
      && !Array.from(document.querySelectorAll('.raDiv, .RadAjaxLoadingPanel, [aria-busy="true"]'))
        .some((element) => element.getClientRects().length > 0),
    signature: Array.from(document.querySelectorAll('#pageContent_availableMajorsList, #pageContent_availableAuditsList'))
      .map((select) => `${select.value}:${Array.from(select.options).map((o) => `${o.value}:${o.textContent}`).join('|')}`).join(';'),
  };
}

export function chooseAuditOption(kind, expected) {
  if (!['major_area', 'audit'].includes(kind)) return {found: false, matched: false, changed: false};
  const selector = kind === "major_area"
    ? "#pageContent_availableMajorsList"
    : "#pageContent_availableAuditsList";
  const select = document.querySelector(selector);
  if (!select || select.disabled) return { found: false, matched: false, changed: false };

  const options = Array.from(select.options);
  const normalize = (label) => label?.replace(/\s+/g, ' ').trim().toLowerCase();
  const matches = options.filter((candidate) => !candidate.disabled && candidate.value.trim()
    && (expected?.value ? candidate.value === expected.value
      : expected?.label && normalize(candidate.textContent) === normalize(expected.label)));
  const option = matches.length === 1 ? matches[0] : null;
  if (!option) return { found: true, matched: false, changed: false };
  if (select.value === option.value) {
    return { found: true, matched: true, changed: false };
  }

  select.value = option.value;
  select.dispatchEvent(new Event("change", { bubbles: true }));
  return { found: true, matched: true, changed: true };
}

export function clickRunAudit() {
  const button = document.querySelector("#pageContent_runAuditBtn");
  const checkbox = document.querySelector('#pageContent_DegreeAuditWipCheckBox');
  if (!button || button.disabled || !checkbox?.checked || checkbox.disabled) return { found: false };
  button.click();
  return { found: true };
}

export function auditReadyState(token) {
  const spinner = document.querySelector("#pageContent_processingAuditPanel");
  const gate = document.querySelector("#pageContent_btnDeanLetterConfirm");
  const grid = document.querySelector("#pageContent_pageContent_DA_GridPlaceHolderRadGrid");
  return {
    hasResults: !!grid,
    signIn: !!document.querySelector('input[type="password"], form[action*="/cas/login"]'),
    freshResults: !!grid && grid.dataset.ucsbplatAuditRun !== token,
    running: !!spinner && spinner.offsetParent !== null,
    gated: !!gate && gate.offsetParent !== null,
  };
}

export function clickExpandAll() {
  const button = document.querySelector("#pageContent_DA_ExpandAll");
  if (!button) return { found: false };
  button.click();
  return { found: true };
}

export function domSize() {
  return document.getElementsByTagName("*").length;
}

// The degree audit encodes meaning in its exact column spacing, so the markup
// is never reformatted — only whole elements the parser throws away are cut,
// which drops roughly two thirds of the bytes.
export function capturePage(scheduleQuarter = null, scheduleToken = null) {
  if (scheduleQuarter) {
    const dropdown = document.querySelector('#ctl00_pageContent_quarterDropDown, #pageContent_quarterDropDown');
    const selected = dropdown?.selectedOptions[0]?.label.trim().replace(/\s+/g, ' ').toUpperCase();
    if (selected !== scheduleQuarter || document.documentElement.dataset.ucsbplatScheduleRun === scheduleToken) return null;
  }
  delete document.documentElement.dataset.ucsbplatRun;
  const clone = document.documentElement.cloneNode(true);
  delete clone.dataset.ucsbplatScheduleRun;
  for (const node of clone.querySelectorAll('[data-ucsbplat-audit-run]')) delete node.dataset.ucsbplatAuditRun;
  // HTML attributes do not track a select's current value after client-side changes.
  const selects = document.querySelectorAll('select');
  clone.querySelectorAll('select').forEach((select, index) => {
    Array.from(select.options).forEach((option, optionIndex) => {
      option.toggleAttribute('selected', selects[index].options[optionIndex].selected);
    });
  });
  for (const node of clone.querySelectorAll("style, script, noscript, svg")) node.remove();
  return clone.outerHTML;
}
