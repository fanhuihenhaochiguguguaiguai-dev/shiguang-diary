(function () {
  "use strict";
  if (window.ShiguangMarkdownRenderer) return;

  const TOKEN_PREFIX = "SGMATHPLACEHOLDER";

  function protectMath(source) {
    const formulas = [];
    const add = (expression, display) => {
      const token = `${TOKEN_PREFIX}${formulas.length}END`;
      formulas.push({ expression: String(expression || "").trim(), display });
      return token;
    };
    let text = String(source || "");
    text = text.replace(/\\\[([\s\S]*?)\\\]/g, (_, value) => add(value, true));
    text = text.replace(/\$\$([\s\S]*?)\$\$/g, (_, value) => add(value, true));
    text = text.replace(/\\\(([\s\S]*?)\\\)/g, (_, value) => add(value, false));
    text = text.replace(/(^|[^\\$])\$([^$\n]+?)\$/g, (_, lead, value) => `${lead}${add(value, false)}`);
    return { text, formulas };
  }

  function mathHtml(formula) {
    if (!window.katex || !formula.expression) return "";
    try {
      return window.katex.renderToString(formula.expression, {
        displayMode: formula.display,
        throwOnError: false,
        strict: "ignore",
        trust: false,
        output: "htmlAndMathml"
      });
    } catch (_) {
      return `<code>${escapeHtml(formula.expression)}</code>`;
    }
  }

  function escapeHtml(value) {
    return String(value || "").replace(/[&<>"']/g, character => ({
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#39;"
    }[character]));
  }

  function render(value) {
    const source = String(value || "");
    if (!window.marked?.parse || !window.DOMPurify?.sanitize) return escapeHtml(source).replace(/\n/g, "<br>");
    const protectedMath = protectMath(source);
    let html = window.marked.parse(protectedMath.text, {
      gfm: true,
      breaks: true,
      headerIds: false,
      mangle: false
    });
    html = window.DOMPurify.sanitize(html, {
      USE_PROFILES: { html: true },
      ALLOWED_URI_REGEXP: /^(?:(?:https?|mailto):|[^a-z]|[a-z+.-]+(?:[^a-z+.-:]|$))/i
    });
    protectedMath.formulas.forEach((formula, index) => {
      html = html.split(`${TOKEN_PREFIX}${index}END`).join(mathHtml(formula));
    });
    return html;
  }

  function renderInto(node, value) {
    if (!node) return;
    node.innerHTML = render(value);
    node.querySelectorAll("a").forEach(link => {
      link.target = "_blank";
      link.rel = "noopener noreferrer";
    });
  }

  window.ShiguangMarkdownRenderer = Object.freeze({ render, renderInto });
})();
