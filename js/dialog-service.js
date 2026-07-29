(function () {
  "use strict";

  let pendingResolve = null;
  let currentCancelValue = null;

  const byId = id => document.getElementById(id);

  function resetDialog() {
    const modal = byId("appDialog");
    if (!modal) return;
    modal.classList.remove("show");
    byId("appDialogBody").textContent = "";
    byId("appDialogForm").replaceChildren();
    byId("appDialogActions").replaceChildren();
    pendingResolve = null;
    currentCancelValue = null;
  }

  function finish(value) {
    const resolve = pendingResolve;
    resetDialog();
    resolve?.(value);
  }

  function addMessage(container, message) {
    String(message || "").split("\n").forEach((line, index) => {
      if (index) container.appendChild(document.createElement("br"));
      container.appendChild(document.createTextNode(line));
    });
  }

  function addButton(container, label, value, className = "ghost") {
    const button = document.createElement("button");
    button.type = "button";
    button.className = className;
    button.textContent = label;
    button.addEventListener("click", () => finish(value));
    container.appendChild(button);
    return button;
  }

  function showDialog(options = {}) {
    const modal = byId("appDialog");
    if (!modal) return Promise.resolve(options.cancelValue ?? null);
    if (pendingResolve) finish(currentCancelValue);

    const title = byId("appDialogTitle");
    const body = byId("appDialogBody");
    const form = byId("appDialogForm");
    const actions = byId("appDialogActions");
    title.textContent = options.title || "拾光日记";
    body.textContent = "";
    form.replaceChildren();
    actions.replaceChildren();
    addMessage(body, options.message || "");

    currentCancelValue = options.cancelValue ?? null;

    const fields = Array.isArray(options.fields) ? options.fields : [];
    fields.forEach(field => {
      const label = document.createElement("label");
      label.className = "app-dialog-field";
      const caption = document.createElement("span");
      caption.textContent = field.label || field.name;
      label.appendChild(caption);

      let control;
      if (field.type === "select") {
        control = document.createElement("select");
        (field.options || []).forEach(option => {
          const item = document.createElement("option");
          const normalized = typeof option === "string" ? { value: option, label: option } : option;
          item.value = normalized.value;
          item.textContent = normalized.label;
          control.appendChild(item);
        });
      } else {
        control = document.createElement("input");
        control.type = field.type || "text";
        if (field.placeholder) control.placeholder = field.placeholder;
        if (field.maxLength) control.maxLength = field.maxLength;
        if (field.autocomplete) control.autocomplete = field.autocomplete;
      }
      control.name = field.name;
      control.value = field.value ?? "";
      control.required = Boolean(field.required);
      label.appendChild(control);
      form.appendChild(label);
    });

    const choices = Array.isArray(options.choices) && options.choices.length
      ? options.choices
      : [
          { label: options.cancelText || "取消", value: currentCancelValue, className: "ghost" },
          { label: options.confirmText || "确定", value: "__submit__", className: options.danger ? "danger dialog-danger" : "primary" }
        ];

    choices.forEach(choice => {
      const button = document.createElement("button");
      button.type = "button";
      button.className = choice.className || "ghost";
      button.textContent = choice.label;
      button.addEventListener("click", () => {
        if (choice.value !== "__submit__") {
          finish(choice.value);
          return;
        }
        if (!fields.length) {
          finish(true);
          return;
        }
        const result = {};
        for (const field of fields) {
          const control = form.elements.namedItem(field.name);
          if (field.required && !String(control?.value || "").trim()) {
            control?.focus();
            return;
          }
          result[field.name] = control?.value ?? "";
        }
        finish(fields.length === 1 && options.returnSingleValue !== false
          ? result[fields[0].name]
          : result);
      });
      actions.appendChild(button);
    });

    modal.classList.add("show");
    return new Promise(resolve => {
      pendingResolve = resolve;
      requestAnimationFrame(() => {
        const first = form.querySelector("input,select") || actions.querySelector(".primary,button:last-child");
        first?.focus();
      });
    });
  }

  const AppDialog = {
    alert(message, title = "提示") {
      return showDialog({
        title,
        message,
        choices: [{ label: "知道了", value: true, className: "primary" }],
        cancelValue: true
      });
    },

    confirm(message, options = {}) {
      return showDialog({
        title: options.title || "请确认",
        message,
        confirmText: options.confirmText || "确定",
        cancelText: options.cancelText || "取消",
        cancelValue: false,
        danger: Boolean(options.danger),
        fields: [],
        returnSingleValue: false
      }).then(value => value === "__submit__" || value === true);
    },

    prompt(message, options = {}) {
      return showDialog({
        title: options.title || "请输入",
        message,
        fields: [{
          name: "value",
          label: options.label || "内容",
          type: options.type || "text",
          value: options.value || "",
          placeholder: options.placeholder || "",
          maxLength: options.maxLength || 200,
          autocomplete: options.autocomplete || "off",
          required: Boolean(options.required)
        }],
        confirmText: options.confirmText || "确定",
        cancelText: options.cancelText || "取消",
        cancelValue: null,
        returnSingleValue: true
      });
    },

    choice(message, choices, options = {}) {
      return showDialog({
        title: options.title || "请选择",
        message,
        choices: [
          ...choices.map(choice => ({
            label: choice.label,
            value: choice.value,
            className: choice.className || (choice.primary ? "primary" : "ghost")
          })),
          { label: options.cancelText || "取消", value: null, className: "ghost" }
        ],
        cancelValue: null
      });
    },

    form(title, fields, options = {}) {
      return showDialog({
        title,
        message: options.message || "",
        fields,
        confirmText: options.confirmText || "保存",
        cancelText: options.cancelText || "取消",
        cancelValue: null,
        returnSingleValue: false
      });
    },

    close() {
      if (pendingResolve) finish(currentCancelValue);
      else resetDialog();
    }
  };

  document.addEventListener("DOMContentLoaded", () => {
    const modal = byId("appDialog");
    modal?.addEventListener("click", event => {
      if (event.target === modal) AppDialog.close();
    });
    byId("appDialogClose")?.addEventListener("click", () => AppDialog.close());
    document.addEventListener("keydown", event => {
      if (event.key === "Escape" && modal?.classList.contains("show")) AppDialog.close();
    });
  });

  window.AppDialog = AppDialog;
})();
