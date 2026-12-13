"use client"

import React from "react"
import type { VersionBump } from "@supatype/client"
import type { ModelFieldDetails } from "@supatype/common/model-details"
import { FieldInput } from "../inputs/FieldInput.js"
import { useAutoParts } from "../parts.js"
import { useFormControl, useFormState } from "./form-context.js"
import { joinClass } from "./merge-class-names.js"

/** The bump choices, and the words each is shown with. The saved value is the key. */
const BUMP_WORDS: Readonly<Record<VersionBump, string>> = {
  patch: "Patch (a small fix)",
  minor: "Minor (something added)",
  major: "Major (a breaking change)",
}

const BUMP_FIELD: ModelFieldDetails = {
  name: "version_bump",
  label: "Version change",
  widget: "select",
  required: false,
  readOnly: false,
  localized: false,
  showInList: false,
  filterable: false,
  sortable: false,
  options: { values: Object.keys(BUMP_WORDS) },
}

const SUMMARY_FIELD: ModelFieldDetails = {
  name: "change_summary",
  label: "What changed",
  widget: "textarea",
  required: false,
  readOnly: false,
  localized: false,
  showInList: false,
  filterable: false,
  sortable: false,
  validation: { maxLength: 2000 },
}

const BUMP_DISPLAY = { optionLabels: BUMP_WORDS }

function isBump(value: unknown): value is VersionBump {
  return value === "patch" || value === "minor" || value === "major"
}

export interface AutoVersionFieldsProps {
  /** Added to the form's `classNames.fields`: the box around the two fields. */
  className?: string | undefined
}

/**
 * How this save is versioned: how big a change it is (the version label's bump, a patch when left
 * alone) and a line saying what changed. Draw it inside an `AutoForm`, above the submit button; the
 * form sends both with the save. Draws nothing for a model that does not label its versions.
 */
export function AutoVersionFields({ className }: AutoVersionFieldsProps): React.ReactElement | null {
  const { Surface } = useAutoParts()
  const { model, classNames, setVersion } = useFormControl("AutoVersionFields")
  const { version, saving } = useFormState("AutoVersionFields")
  if (model.versions?.labels === undefined) return null
  return (
    <Surface className={joinClass(classNames.fields, className)}>
      <FieldInput
        config={BUMP_FIELD}
        value={version.bump ?? null}
        onChange={(next) => { setVersion({ bump: isBump(next) ? next : undefined }) }}
        readOnly={saving}
        display={BUMP_DISPLAY}
        {...(classNames.field !== undefined && { className: classNames.field })}
        {...(classNames.fieldParts !== undefined && { classNames: classNames.fieldParts })}
      />
      <FieldInput
        config={SUMMARY_FIELD}
        value={version.summary === "" ? null : version.summary}
        onChange={(next) => { setVersion({ summary: typeof next === "string" ? next : "" }) }}
        readOnly={saving}
        {...(classNames.field !== undefined && { className: classNames.field })}
        {...(classNames.fieldParts !== undefined && { classNames: classNames.fieldParts })}
      />
    </Surface>
  )
}
