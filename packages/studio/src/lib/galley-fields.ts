import type { FieldConfig, ModelConfig } from "../config.js"
import { recordTitleColumn } from "./record-title.js"

/** The widgets Galley sets on its page: the long-form content a writer composes in a document. */
const DOCUMENT_WIDGETS: readonly string[] = ["blocks", "richtext"]

/** Whether `field` is set on Galley's page (a blocks or rich text field the form shows). */
export function isDocumentField(field: FieldConfig): boolean {
  return DOCUMENT_WIDGETS.includes(field.widget) && field.hidden !== true
}

/** Whether a record with these main fields can be edited in Galley: it has at least one document field. */
export function galleyOffered(fields: readonly FieldConfig[]): boolean {
  return fields.some(isDocumentField)
}

/** The main fields split by where Galley puts them. */
export interface GalleyFields {
  /** The record's title, drawn as the page's heading; absent when the model has no plain text title. */
  title: FieldConfig | undefined
  /** The blocks and rich text fields, in schema order, drawn on the page. */
  document: FieldConfig[]
  /** Every other main field, which moves to the sidebar's Record tab. */
  record: FieldConfig[]
}

/**
 * Splits the main fields for Galley. The title is the field Studio already calls the record's
 * title (see `recordTitleColumn`), when it is a plain text field.
 */
export function splitGalleyFields(model: ModelConfig, fields: readonly FieldConfig[]): GalleyFields {
  const column = recordTitleColumn(model)
  const title = fields.find((f) => f.name === column && f.widget === "text" && f.hidden !== true)
  const document = fields.filter(isDocumentField)
  return { title, document, record: fields.filter((f) => f !== title && !document.includes(f)) }
}
