import type { Diagnostic, SourceLocation } from '../diagnostics.js';
import { diagnostic } from '../diagnostics.js';
import { componentLocation, type OdeDocument } from '../format/content-xml.js';
import { liftTextContentEdit, type XmlTextContent } from '../parse/xml.js';
import { looksLikeHtml } from '../parse/html.js';
import type { Limits } from '../limits.js';
import { derive, scanCssText, scanHtml, scanJson, scanPlainText, type FoundReference, type Lift, type Representation, type ScanContext } from '../refs/scan.js';

/**
 * Enumerates the text sources of a package and scans them for references:
 * the editable representation (content.xml), the published one (index.html,
 * html/*.html), the search index, stylesheets and HTML/SVG resources.
 */

export interface ScanSink {
  found: FoundReference[];
  diagnostics: Diagnostic[];
}

function baseContext(
  entry: string,
  representation: Representation,
  location: SourceLocation,
  lift: Lift | undefined,
  limits: Limits,
  sink: ScanSink,
): ScanContext {
  return {
    entry,
    representation,
    location: { entry, ...location },
    via: [],
    lift,
    kind: 'explicit',
    depth: 0,
    maxDepth: limits.maxDecodeLayers * 4,
    maxJsonDepth: limits.maxJsonDepth,
    emit: (f) => sink.found.push(f),
    onMalformedJson: (loc) =>
      sink.diagnostics.push(
        diagnostic('json-properties-malformed', 'JSON data is malformed; it is kept verbatim and scanned only for placeholders', { location: loc }),
      ),
  };
}

/** Lift for an XML element's text content (CDATA or escaped text) in content.xml. */
function xmlLift(content: XmlTextContent): Lift {
  return (edit) => liftTextContentEdit(content, edit);
}

/** Scans every component and HTML-bearing property of content.xml. */
export function scanContentXml(ode: OdeDocument, limits: Limits, sink: ScanSink): void {
  const entry = 'content.xml';
  // Fields can be visited out of order. Cache line numbers every 4 Ki code units to bound rescans.
  const source = ode.xml.source;
  const lines = [1];
  function lineAt(content: XmlTextContent): number | undefined {
    const first = content.chunks[0];
    if (!first) return undefined;
    const end = first.chunk.rawStart;
    const stride = 4096;
    const block = Math.min(Math.floor(end / stride), lines.length - 1);
    let line = lines[block]!;
    for (let i = block * stride; i < end; i++) {
      if (source.charCodeAt(i) === 10) line++;
      if ((i + 1) % stride === 0) lines.push(line);
    }
    return line;
  }

  for (const component of ode.components) {
    const loc = componentLocation(ode, component);
    if (component.htmlView && component.htmlView.text.trim() !== '') {
      const ctx = baseContext(entry, 'editable', { ...loc, field: 'htmlView', line: lineAt(component.htmlView) }, xmlLift(component.htmlView), limits, sink);
      scanHtml(component.htmlView.text, derive(ctx, { layer: xmlLayer(component.htmlView) }), true);
    }
    if (component.jsonProperties && component.jsonProperties.text.trim() !== '') {
      const ctx = baseContext(
        entry,
        'editable',
        { ...loc, field: 'jsonProperties', line: lineAt(component.jsonProperties) },
        xmlLift(component.jsonProperties),
        limits,
        sink,
      );
      scanJson(component.jsonProperties.text, derive(ctx, { layer: xmlLayer(component.jsonProperties) }));
    }
  }
  for (const prop of ode.properties) {
    if (prop.key === 'pp_screenshot' || prop.value.text.trim() === '') continue;
    const ctx = baseContext(entry, 'editable', { field: `odeProperty:${prop.key}`, line: lineAt(prop.value) }, xmlLift(prop.value), limits, sink);
    const child = derive(ctx, { layer: xmlLayer(prop.value) });
    if (looksLikeHtml(prop.value.text)) scanHtml(prop.value.text, child, true);
    else scanPlainText(prop.value.text, child);
  }
}

function xmlLayer(content: XmlTextContent): string {
  return content.chunks.some((c) => c.chunk.kind === 'cdata') ? 'xml-cdata' : 'xml-text';
}

/** Scans a published HTML page or an HTML/SVG resource. */
export function scanHtmlFile(entry: string, text: string, representation: Representation, limits: Limits, sink: ScanSink): void {
  const identity: Lift = (e) => e;
  scanHtml(text, baseContext(entry, representation, {}, identity, limits, sink), false);
}

/** Scans a stylesheet. */
export function scanCssFile(entry: string, text: string, representation: Representation, limits: Limits, sink: ScanSink): void {
  const identity: Lift = (e) => e;
  scanCssText(text, baseContext(entry, representation, {}, identity, limits, sink));
}

const SEARCH_ASSIGNMENT = /^\s*window\.exeSearchData\s*=\s*/;

/** Scans search_index.js (window.exeSearchData = {JSON};). Returns false if the format is unknown. */
export function scanSearchIndex(entry: string, text: string, limits: Limits, sink: ScanSink): boolean {
  const m = SEARCH_ASSIGNMENT.exec(text);
  if (!m) {
    scanPlainText(text, baseContext(entry, 'search-index', {}, undefined, limits, sink));
    return false;
  }
  const start = m[0].length;
  const end = text.replace(/;\s*$/, '').length;
  const json = text.slice(start, end);
  const lift: Lift = (e) => ({ start: e.start + start, end: e.end + start, text: e.text });
  const ctx = baseContext(entry, 'search-index', {}, lift, limits, sink);
  if (!scanJson(json, derive(ctx, { layer: 'json' }), true)) {
    scanPlainText(text, baseContext(entry, 'search-index', {}, undefined, limits, sink));
    return false;
  }
  return true;
}
