/**
 * Approved Meta templates as the composer uses them. Only templates whose
 * variables are all in the body are sendable from the inbox; media headers,
 * header variables and dynamic URL buttons need inputs the composer lacks.
 */

function placeholderNumbers(text) {
  const found = new Set();
  for (const match of String(text || "").matchAll(/\{\{\s*(\d+)\s*\}\}/g)) {
    found.add(Number(match[1]));
  }
  return [...found].sort((a, b) => a - b);
}

function componentOf(template, type) {
  return (template?.components || []).find((component) => String(component?.type || "").toUpperCase() === type);
}

export function templateBodyText(template) {
  return String(componentOf(template, "BODY")?.text || template?.bodyText || "");
}

export function templateParamCount(template) {
  const numbers = placeholderNumbers(templateBodyText(template));
  return numbers.length ? numbers[numbers.length - 1] : 0;
}

export function isComposerSupportedTemplate(template) {
  const header = componentOf(template, "HEADER");
  if (header) {
    const format = String(header.format || "TEXT").toUpperCase();
    if (format !== "TEXT") return false;
    if (placeholderNumbers(header.text).length > 0) return false;
  }
  const buttons = componentOf(template, "BUTTONS");
  for (const button of buttons?.buttons || []) {
    if (String(button?.type || "").toUpperCase() === "URL" && placeholderNumbers(button.url).length > 0) {
      return false;
    }
  }
  return true;
}

/** Normalized shape returned by GET /api/whatsapp/templates. */
export function toComposerTemplate(template) {
  return {
    name: String(template?.name || ""),
    language: String(template?.language || "he"),
    category: String(template?.category || ""),
    bodyText: templateBodyText(template),
    headerText: String(componentOf(template, "HEADER")?.text || ""),
    paramCount: templateParamCount(template),
  };
}

export function renderTemplateText(template, params = []) {
  const body = String(template?.bodyText ?? templateBodyText(template));
  const rendered = body.replace(/\{\{\s*(\d+)\s*\}\}/g, (whole, index) => {
    const value = params[Number(index) - 1];
    return value ? String(value) : whole;
  });
  return [template?.headerText, rendered].filter(Boolean).join("\n");
}

export function templateBodyComponents(params = []) {
  const values = (params || []).map((value) => String(value ?? "").trim());
  if (!values.length) return [];
  return [
    {
      type: "body",
      parameters: values.map((text) => ({ type: "text", text })),
    },
  ];
}

/** Cloud API template body. Templates with no variables must omit `components`. */
export function buildTemplatePayload({ to, templateName, languageCode = "he", components = [] }) {
  const template = { name: templateName, language: { code: languageCode || "he" } };
  if (Array.isArray(components) && components.length > 0) template.components = components;
  return { messaging_product: "whatsapp", to, type: "template", template };
}
