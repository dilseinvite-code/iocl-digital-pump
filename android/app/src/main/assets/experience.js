// Presentation-only controller. The existing report app owns authorization,
// request validation, data snapshots, exports, and native storage.
(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  const pages = ['reports', 'details', 'export'];
  const choices = [...document.querySelectorAll('.report-choice')];
  const sections = [...document.querySelectorAll('.report-section')];
  let current = 'reports';
  let wasHome = false;
  let wasOutput = false;

  const inHome = () => !$('home').hidden;
  // app.js disables every form control while an operation is in flight.
  const isBusy = () => $('logout').disabled;

  function placeNotice(page) {
    const status = $('status');
    if (!inHome()) $('login').insertAdjacentElement('afterend', status);
    else if (page === 'details') $('retrieve').insertAdjacentElement('afterend', status);
    else if (page === 'export') document.querySelector('.download-list').insertAdjacentElement('afterend', status);
    else $('reports-view').append(status);
  }

  function syncSearch() {
    const search = $('search'), outlet = $('outlet');
    $('outlet-search').hidden = !search.value && outlet.options.length === 1 && !!outlet.value;
  }

  function go(page, focus = true) {
    current = page;
    for (const name of pages) $(name + '-view').hidden = name !== page;
    document.querySelectorAll('[data-progress]').forEach(step => {
      const name = step.dataset.progress;
      const active = name === page;
      if (active) step.setAttribute('aria-current', 'step');
      else step.removeAttribute('aria-current');
      step.classList.toggle('done', pages.indexOf(name) < pages.indexOf(page));
    });
    placeNotice(page);
    if (focus) {
      const heading = $(page + '-heading');
      window.scrollTo(0, 0);
      if (heading) heading.focus({ preventScroll: true });
    }
  }

  function clearNotice() {
    $('status').textContent = '';
    $('status').hidden = true;
  }

  function updateCatalogue() {
    // Ignore transient "all buttons disabled" while retrieving/exporting.
    if (!inHome() || isBusy()) return;
    for (const choice of choices) choice.hidden = choice.disabled;
    for (const section of sections) {
      const count = [...section.querySelectorAll('.report-choice')].filter(c => !c.hidden).length;
      section.hidden = count === 0;
      const badge = section.querySelector('.report-count');
      if (badge) badge.textContent = count + (count === 1 ? ' report' : ' reports');
    }
    const more = sections.filter(s => s.classList.contains('accordion')).some(s => !s.hidden);
    $('more-reports').hidden = !more;
    document.querySelector('.other-heading').hidden = !more;
    $('empty-reports').hidden = choices.some(c => !c.hidden);
  }

  function sync() {
    const home = inHome(), output = !$('output').hidden;
    if (home && !wasHome) {
      go('reports');
    } else if (!home && wasHome) {
      go('reports', false);
      for (const section of sections) if (section.tagName === 'DETAILS') section.open = false;
      $('report-summary').open = false;
    }
    if (home && output && !wasOutput) {
      $('report-summary').open = false;
      go('export');
    }
    // A revoked session or a new selection never exposes the previous result.
    if (home && !output && current === 'export') go('details');
    wasHome = home;
    wasOutput = output;
    updateCatalogue();
    syncSearch();
    $('home').setAttribute('aria-busy', String(home && isBusy()));
  }

  for (const choice of choices) {
    choice.addEventListener('click', () => {
      if (!inHome() || choice.disabled) return;
      if ($('search').value) {
        $('search').value = '';
        $('search').dispatchEvent(new Event('input', { bubbles: true }));
      }
      syncSearch();
      $('selected-report-name').textContent = choice.querySelector('strong').textContent;
      $('selected-report-description').textContent = choice.querySelector('small').textContent;
      go('details');
    });
  }
  $('search').addEventListener('input', syncSearch);
  $('back-to-reports').addEventListener('click', () => { if (!isBusy()) { clearNotice(); go('reports'); } });
  $('edit-filters').addEventListener('click', () => { if (!isBusy()) { clearNotice(); go('details'); } });
  $('choose-another').addEventListener('click', () => { if (!isBusy()) { clearNotice(); go('reports'); } });
  for (const accordion of sections.filter(s => s.tagName === 'DETAILS')) {
    accordion.addEventListener('toggle', () => {
      if (accordion.open) for (const other of sections) if (other !== accordion && other.tagName === 'DETAILS') other.open = false;
    });
  }

  // Mutation callbacks run after app.js has completed its synchronous updates;
  // this preserves the application's existing capability filtering and errors.
  const observer = new MutationObserver(sync);
  observer.observe($('home'), { attributes: true, attributeFilter: ['hidden'] });
  observer.observe($('output'), { attributes: true, attributeFilter: ['hidden'] });
  observer.observe($('logout'), { attributes: true, attributeFilter: ['disabled'] });
  for (const choice of choices) observer.observe(choice, { attributes: true, attributeFilter: ['disabled'] });
  window.reportExperienceBack = () => {
    if (!inHome()) return false;
    if (isBusy()) return true;
    if (current === 'export') { clearNotice(); go('details'); return true; }
    if (current === 'details') { clearNotice(); go('reports'); return true; }
    return false;
  };
  placeNotice(current);
  sync();
})();
