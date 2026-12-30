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
  const enrolledUnits = document.querySelector('[id="ctl00_pageContent_totalUnitsScheduleLabel"], [id="pageContent_totalUnitsScheduleLabel"]');
  const combinedUnits = document.querySelector('[id="ctl00_pageContent_totalUnitsScheduleWaitlistLabel"], [id="pageContent_totalUnitsScheduleWaitlistLabel"]');
  const busy = Array.from(document.querySelectorAll('.raDiv, .RadAjaxLoadingPanel, [aria-busy="true"]'))
    .some(element => element.getClientRects().length > 0);
  const quarter = dropdown?.selectedOptions[0]?.textContent.trim() || null;
  const enrolledGrid = grid?.cloneNode(true);
  const nonEnrollment = /wait[\s_-]*list|registration[\s_-]*cart/i;
  const waitlist = /wait[\s_-]*list/i;
  const markers = node => `${node.id} ${node.getAttribute('class') || ''} ${node.getAttribute('data-status') || ''}`;
  function removeNonEnrollment(container) {
    for (const node of container?.querySelectorAll('*') || []) {
      if (nonEnrollment.test(markers(node))) node.remove();
    }
  }
  removeNonEnrollment(enrolledGrid);
  const enrolledItems = Array.from(enrolledGrid?.querySelectorAll('.scheduleItem') || []);
  const unitTotal = /^(\d+(?:\.\d+)?)(?:\s+units?)?$/i;
  const classUnits = /^(\d+(?:\.\d+)?) Units$/;
  const unscheduled = /^(?:t\.?b\.?a\.?|to be announced|arranged|by arrangement|asynchronous)$/i;
  const clockTime = /^(0?[1-9]|1[0-2]):([0-5]?[0-9])\s+([AP]M)$/i;
  const finalTime = /^[a-z]+,\s*([a-z]+) (\d{1,2}), (\d{4})\s+(\d{1,2}:\d{2}\s*[AP]M\s*-\s*\d{1,2}:\d{2}\s*[AP]M)$/i;
  const noFinal = /^no final(?: exam)?(?:(?: is)? scheduled)?\.?$/i;
  const months = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august',
    'september', 'october', 'november', 'december'];
  function text(element) {
    return (element?.textContent || '').replace(/\s+/g, ' ').trim();
  }
  function completeTimeRange(range) {
    const clocks = range.split('-');
    if (clocks.length !== 2) return false;
    const [start, end] = clocks.map(clock => {
      const match = clockTime.exec(clock.trim());
      if (!match) return null;
      const [, hour, minute, period] = match;
      return (Number(hour) % 12) * 60 + Number(minute) + (period.toUpperCase() === 'PM' ? 720 : 0);
    });
    return start !== null && end !== null && start < end;
  }
  function completeFinalTime(details) {
    if (noFinal.test(details)) return true;
    const match = finalTime.exec(details);
    if (!match) return false;
    const [, monthName, day, year, times] = match;
    const month = months.indexOf(monthName.toLowerCase());
    if (month === -1 || Number(year) === 0) return false;
    const date = new Date(0);
    date.setUTCFullYear(Number(year), month, Number(day));
    return date.getUTCMonth() === month && date.getUTCDate() === Number(day)
      && completeTimeRange(times.replace(/\s*([AP]M)/gi, ' $1'));
  }
  function completeListedFinals() {
    const acronym = heading => text(heading).split(/\s+-\s+/)[0];
    const enrolledCodes = new Set(enrolledItems.map(item => acronym(item.querySelector('p.courseTitle'))));
    return Array.from(document.querySelectorAll('div.finalBlock')).every(block => {
      for (let node = block; node; node = node.parentElement) {
        if (nonEnrollment.test(markers(node))) return true;
      }
      const enrolledBlock = block.cloneNode(true);
      removeNonEnrollment(enrolledBlock);
      const heading = enrolledBlock.querySelector('span.fontbold');
      if (!heading || !enrolledCodes.has(acronym(heading))) return true;
      return completeFinalTime(text(enrolledBlock.querySelectorAll('div')[1]));
    });
  }
  function completeMeeting(session) {
    function column(selector) {
      const cells = Array.from(session.querySelectorAll(selector));
      const cell = cells.find(element => element.closest('.session') === session);
      cell?.querySelectorAll('label').forEach(label => label.remove());
      return text(cell);
    }
    const days = column('.col-lg-days');
    const time = column('.col-lg-time');
    const scheduledDays = /^[MTWRF]+$/.test(days.replace(/\s/g, ''));
    if (unscheduled.test(time)) return !days || unscheduled.test(days) || scheduledDays;
    const hasTimeRange = completeTimeRange(time);
    if (unscheduled.test(days)) return !time || hasTimeRange;
    return (scheduledDays && hasTimeRange) || (!days && !time && unscheduled.test(text(session)));
  }
  function completeItemUnits(item) {
    const own = selector => Array.from(item.querySelectorAll(selector))
      .filter(element => element.closest('.scheduleItem') === item);
    const heading = own('p.courseTitle')[0];
    const fields = Array.from(own('div.col-lg-info-first')[0]?.querySelectorAll('div') || [])
      .filter(element => element.closest('.scheduleItem') === item).map(text);
    const units = fields.map(value => classUnits.exec(value)).findLast(Boolean);
    const sessions = own('.session');
    const populatedWrappers = new Set(sessions.map(session => session.closest('.col-lg-info-second')));
    // An empty meeting wrapper may still be loading even if the enrollment totals match.
    if (own('.col-lg-info-second').some(wrapper => !populatedWrappers.has(wrapper))) return null;
    const completeTiming = sessions.length
      ? sessions.every(completeMeeting)
      : fields.some(value => /^Grading:\s*\S/.test(value));
    // Without a meeting wrapper, complete enrollment metadata still identifies a course.
    if (!/\d/.test(text(heading).split(/\s+-\s+/)[0])
        || !fields.some(value => /^\d{5}$/.test(value)) || !units || !completeTiming) return null;
    return Number(units[1]);
  }
  const rowUnits = enrolledItems.map(completeItemUnits);
  function hasWaitlistMarkup() {
    const row = '.scheduleItem, .session';
    return Array.from(document.querySelectorAll('[id], [class], [data-status]')).some(node =>
      node !== combinedUnits && waitlist.test(markers(node))
      && (grid?.contains(node) || node.matches(row) || !!node.querySelector(row)));
  }
  // Require a total that corroborates the rendered rows. Mixed schedule totals
  // cannot distinguish enrolled and waitlisted units.
  const totalLabel = enrolledUnits || (combinedUnits && !hasWaitlistMarkup() ? combinedUnits : null);
  const reportedUnits = unitTotal.exec(text(totalLabel));
  const parsedUnits = rowUnits.reduce((sum, units) => sum + (units ?? 0), 0);
  const complete = rowUnits.every(units => units !== null) && !!reportedUnits
    && Math.abs(Number(reportedUnits[1]) - parsedUnits) <= 1e-6;
  return {
    found: !!dropdown,
    signIn: !!document.querySelector('input[type="password"], form[action*="/cas/login"]'),
    ready: document.readyState === 'complete' && /^(fall|winter|spring|summer)\s+\d{4}\b/i.test(quarter || '')
      && !busy && complete && completeListedFinals(),
    quarter,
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

export function goldSelectOptions(kind) {
  const listingAudits = kind === 'audits';
  const selector = listingAudits
    ? '#pageContent_availableAuditsList'
    : '#pageContent_availableMajorsList';
  const select = document.querySelector(selector);
  const busy = Array.from(document.querySelectorAll('.raDiv, .RadAjaxLoadingPanel, [aria-busy="true"]'))
    .some((element) => element.getClientRects().length > 0);
  const options = Array.from(select?.options || [])
    .filter((option) => option.value.trim() && !option.disabled && option.textContent.trim().length <= 200)
    .map((option) => ({value: option.value.trim(), label: option.textContent.trim()}));
  return {
    found: !!select,
    signIn: !!document.querySelector('input[type="password"], form[action*="/cas/login"]'),
    ready: document.readyState === 'complete' && !!select && !select.disabled && !busy,
    options,
    signature: `${select?.value || ''}:${options.map((option) => `${option.value}:${option.label}`).join('|')}`,
  };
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
