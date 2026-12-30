import type { WidgetProps } from "./FieldWidget.js"
import { useRecordField } from "./block-depth.js"
import { useBlockDrag, type BlockDrag } from "./block-drag.js"
import { useBlockInspection } from "./block-inspection.js"
import type { BodyContext } from "./BlockBody.js"
import { useBlockEditor, type BlockEditor } from "./BlocksWidget.js"

/** Everything the frames, inserters and appender of one blocks field share. */
export interface BlockList {
  editor: BlockEditor
  field: BodyContext
  drag: BlockDrag
  /** True when no sidebar shows the selected block's fields, so they are drawn under the block. */
  inline: boolean
  /** The record field these blocks sit in, for the lists nested in them. */
  recordField: string
}

/** The blocks field's editor, its drag to reorder and its link to the sidebar, as one thing to hand down. */
export function useBlockList(props: WidgetProps): BlockList {
  const editor = useBlockEditor(props)
  const drag = useBlockDrag(editor.relocate)
  const recordField = useRecordField(props.config.name)
  const sidebar = useBlockInspection({ editor, field: props, value: props.value, recordField })
  return { editor, field: props, drag, inline: !sidebar, recordField }
}
