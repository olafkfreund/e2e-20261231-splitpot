'use strict';

(function () {
  /** Current data, as last loaded from the API. */
  const state = {
    people: [],
    expenses: [],
    payments: [],
    balances: [],
    settlement: [],
  };

  /** Participant choices in the expense form, kept across re-renders: id -> {checked, shares}. */
  const participantChoices = new Map();

  const MAX_AMOUNT_CENTS = 1000000000;

  function $(id) {
    const el = document.getElementById(id);
    if (!el) throw new Error('missing element #' + id);
    return el;
  }

  /** Creates an element; text is always set as text, never as HTML. */
  function el(tag, options) {
    const node = document.createElement(tag);
    if (options) {
      if (options.className) node.className = options.className;
      if (options.text !== undefined) node.textContent = String(options.text);
      if (options.attrs) {
        for (const [key, value] of Object.entries(options.attrs)) node.setAttribute(key, String(value));
      }
    }
    return node;
  }

  // ---------------------------------------------------------------- money

  /** Formats whole cents as "12.34" (with a leading "-" when negative). */
  function formatCents(cents) {
    const sign = cents < 0 ? '-' : '';
    const abs = Math.abs(cents);
    const whole = Math.floor(abs / 100);
    const rest = String(abs % 100).padStart(2, '0');
    return sign + whole.toLocaleString('en-US') + '.' + rest;
  }

  /**
   * Parses "12", "12.3", "12.34" or "12,34" into whole cents without floating
   * point maths. Returns null when the text is not such an amount.
   */
  function parseAmount(text) {
    const match = /^(\d{1,7})(?:[.,](\d{1,2}))?$/.exec(text.trim());
    if (!match) return null;
    const whole = Number(match[1]);
    const fraction = match[2] ? Number(match[2].padEnd(2, '0')) : 0;
    return whole * 100 + fraction;
  }

  function amountFromInput(input, label) {
    const cents = parseAmount(input.value);
    if (cents === null) {
      throw new Error(label + ' must be a number like 12.34');
    }
    if (cents < 1 || cents > MAX_AMOUNT_CENTS) {
      throw new Error(label + ' must be between 0.01 and ' + formatCents(MAX_AMOUNT_CENTS));
    }
    return cents;
  }

  // ---------------------------------------------------------------- messages

  function showError(text) {
    $('message-text').textContent = text;
    $('message').hidden = false;
  }

  function clearError() {
    $('message').hidden = true;
    $('message-text').textContent = '';
  }

  // ---------------------------------------------------------------- API

  /** Calls the JSON API. Throws an Error whose message is the server's reason. */
  async function api(method, path, body) {
    const init = { method, headers: { Accept: 'application/json' } };
    if (body !== undefined) {
      init.headers['Content-Type'] = 'application/json';
      init.body = JSON.stringify(body);
    }
    let response;
    try {
      response = await fetch(path, init);
    } catch {
      throw new Error('Could not reach the server. Please check that Splitpot is running.');
    }
    if (response.status === 204) return null;
    let data = null;
    const text = await response.text();
    if (text) {
      try {
        data = JSON.parse(text);
      } catch {
        data = null;
      }
    }
    if (!response.ok) {
      const detail = data && typeof data.detail === 'string' && data.detail ? data.detail : response.statusText;
      throw new Error(detail || 'Request failed with status ' + response.status);
    }
    return data;
  }

  async function refresh() {
    const [people, expenses, payments, balances, settlement] = await Promise.all([
      api('GET', '/api/people'),
      api('GET', '/api/expenses'),
      api('GET', '/api/payments'),
      api('GET', '/api/balances'),
      api('GET', '/api/settlement'),
    ]);
    state.people = people;
    state.expenses = expenses;
    state.payments = payments;
    state.balances = balances;
    state.settlement = settlement;
    render();
  }

  /** Runs a change, shows its reason when refused, and reloads the data. */
  async function perform(action, button) {
    clearError();
    if (button) button.disabled = true;
    let ok = false;
    try {
      await action();
      ok = true;
    } catch (err) {
      showError(err instanceof Error ? err.message : String(err));
    } finally {
      if (button) button.disabled = false;
    }
    try {
      await refresh();
    } catch (err) {
      showError(err instanceof Error ? err.message : String(err));
    }
    return ok;
  }

  // ---------------------------------------------------------------- rendering

  function personName(id) {
    const person = state.people.find((p) => p.id === id);
    return person ? person.name : 'person #' + id;
  }

  function deleteButton(label, onClick) {
    const button = el('button', { className: 'danger', text: 'Delete', attrs: { type: 'button', 'aria-label': label } });
    button.addEventListener('click', () => {
      void perform(onClick, button);
    });
    return button;
  }

  function setEmpty(emptyId, isEmpty) {
    $(emptyId).hidden = !isEmpty;
  }

  function renderPeople() {
    const list = $('people-list');
    list.replaceChildren();
    for (const person of state.people) {
      const li = el('li');
      li.append(
        el('span', { className: 'item-main', text: person.name }),
        deleteButton('Delete ' + person.name, () => api('DELETE', '/api/people/' + person.id)),
      );
      list.append(li);
    }
    setEmpty('people-empty', state.people.length === 0);
  }

  function renderBalances() {
    const body = $('balances-body');
    body.replaceChildren();
    for (const balance of state.balances) {
      const tr = el('tr');
      const amountClass = balance.balance_cents > 0 ? 'num positive' : balance.balance_cents < 0 ? 'num negative' : 'num';
      tr.append(
        el('td', { text: balance.name }),
        el('td', { className: amountClass, text: formatCents(balance.balance_cents) }),
      );
      body.append(tr);
    }
    const empty = state.balances.length === 0;
    $('balances-table').hidden = empty;
    setEmpty('balances-empty', empty);
  }

  function renderSettlement() {
    const list = $('settlement-list');
    list.replaceChildren();
    for (const step of state.settlement) {
      list.append(
        el('li', {
          text: personName(step.from) + ' pays ' + personName(step.to) + ' ' + formatCents(step.amount_cents),
        }),
      );
    }
    setEmpty('settlement-empty', state.settlement.length === 0);
  }

  function renderExpenses() {
    const list = $('expenses-list');
    list.replaceChildren();
    for (const expense of state.expenses) {
      const li = el('li');
      const main = el('div', { className: 'item-main' });
      main.append(
        el('div', {
          text: expense.description + ': ' + formatCents(expense.amount_cents) + ', paid by ' + personName(expense.paid_by),
        }),
      );
      const shares = expense.participants
        .map((p) => personName(p.person_id) + ' owes ' + formatCents(p.owes_cents) + (p.shares !== 1 ? ' (' + p.shares + ' shares)' : ''))
        .join('; ');
      main.append(el('div', { className: 'item-detail', text: shares }));
      li.append(main, deleteButton('Delete expense ' + expense.description, () => api('DELETE', '/api/expenses/' + expense.id)));
      list.append(li);
    }
    setEmpty('expenses-empty', state.expenses.length === 0);
  }

  function renderPayments() {
    const list = $('payments-list');
    list.replaceChildren();
    for (const payment of state.payments) {
      const li = el('li');
      const text = personName(payment.from) + ' paid ' + personName(payment.to) + ' ' + formatCents(payment.amount_cents);
      li.append(
        el('span', { className: 'item-main', text }),
        deleteButton('Delete payment: ' + text, () => api('DELETE', '/api/payments/' + payment.id)),
      );
      list.append(li);
    }
    setEmpty('payments-empty', state.payments.length === 0);
  }

  /** Fills a <select> with the people, keeping the current choice when that person still exists. */
  function fillPeopleSelect(select, placeholder) {
    const previous = select.value;
    select.replaceChildren(el('option', { text: placeholder, attrs: { value: '' } }));
    for (const person of state.people) {
      select.append(el('option', { text: person.name, attrs: { value: person.id } }));
    }
    select.value = state.people.some((p) => String(p.id) === previous) ? previous : '';
  }

  function renderParticipants() {
    const container = $('participants-list');
    container.replaceChildren();
    const ids = new Set(state.people.map((p) => p.id));
    for (const id of [...participantChoices.keys()]) {
      if (!ids.has(id)) participantChoices.delete(id);
    }
    for (const person of state.people) {
      if (!participantChoices.has(person.id)) participantChoices.set(person.id, { checked: true, shares: '1' });
      const choice = participantChoices.get(person.id);
      const row = el('div', { className: 'participant' });
      const checkId = 'participant-' + person.id;
      const check = el('input', { attrs: { type: 'checkbox', id: checkId } });
      check.checked = choice.checked;
      const label = el('label', { text: person.name, attrs: { for: checkId } });
      const shares = el('input', {
        attrs: { type: 'number', min: 1, max: 1000, step: 1, 'aria-label': 'Shares for ' + person.name },
      });
      shares.value = choice.shares;
      shares.disabled = !choice.checked;
      check.addEventListener('change', () => {
        choice.checked = check.checked;
        shares.disabled = !check.checked;
      });
      shares.addEventListener('input', () => {
        choice.shares = shares.value;
      });
      row.append(check, label, shares);
      container.append(row);
    }
    setEmpty('participants-empty', state.people.length === 0);
  }

  function render() {
    renderPeople();
    renderBalances();
    renderSettlement();
    renderExpenses();
    renderPayments();
    fillPeopleSelect($('expense-paid-by'), 'Choose who paid');
    fillPeopleSelect($('payment-from'), 'Choose who paid');
    fillPeopleSelect($('payment-to'), 'Choose who received');
    renderParticipants();
  }

  // ---------------------------------------------------------------- forms

  function selectedPersonId(select, label) {
    if (select.value === '') throw new Error('Choose ' + label);
    return Number(select.value);
  }

  function readParticipants() {
    const participants = [];
    for (const person of state.people) {
      const choice = participantChoices.get(person.id);
      if (!choice || !choice.checked) continue;
      const text = String(choice.shares).trim();
      const shares = /^\d+$/.test(text) ? Number(text) : NaN;
      if (!Number.isInteger(shares) || shares < 1 || shares > 1000) {
        throw new Error('Shares for ' + person.name + ' must be a whole number from 1 to 1000');
      }
      participants.push({ person_id: person.id, shares });
    }
    if (participants.length === 0) throw new Error('Choose at least one participant');
    return participants;
  }

  function setupForms() {
    const personForm = $('person-form');
    personForm.addEventListener('submit', async (event) => {
      event.preventDefault();
      const input = $('person-name');
      const ok = await perform(() => api('POST', '/api/people', { name: input.value }), personForm.querySelector('button[type="submit"]'));
      if (ok) {
        input.value = '';
        input.focus();
      }
    });

    const expenseForm = $('expense-form');
    expenseForm.addEventListener('submit', async (event) => {
      event.preventDefault();
      const description = $('expense-description');
      const amount = $('expense-amount');
      const ok = await perform(() => {
        const body = {
          description: description.value,
          paid_by: selectedPersonId($('expense-paid-by'), 'who paid'),
          amount_cents: amountFromInput(amount, 'Amount'),
          participants: readParticipants(),
        };
        return api('POST', '/api/expenses', body);
      }, expenseForm.querySelector('button[type="submit"]'));
      if (ok) {
        description.value = '';
        amount.value = '';
        description.focus();
      }
    });

    const paymentForm = $('payment-form');
    paymentForm.addEventListener('submit', async (event) => {
      event.preventDefault();
      const amount = $('payment-amount');
      const ok = await perform(() => {
        const body = {
          from: selectedPersonId($('payment-from'), 'who paid'),
          to: selectedPersonId($('payment-to'), 'who received'),
          amount_cents: amountFromInput(amount, 'Amount'),
        };
        return api('POST', '/api/payments', body);
      }, paymentForm.querySelector('button[type="submit"]'));
      if (ok) amount.value = '';
    });

    $('participants-all').addEventListener('click', () => {
      for (const choice of participantChoices.values()) choice.checked = true;
      renderParticipants();
    });
    $('participants-none').addEventListener('click', () => {
      for (const choice of participantChoices.values()) choice.checked = false;
      renderParticipants();
    });

    $('message-close').addEventListener('click', clearError);
  }

  async function start() {
    setupForms();
    try {
      await refresh();
    } catch (err) {
      showError(err instanceof Error ? err.message : String(err));
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => void start());
  } else {
    void start();
  }
})();
