"use client"

import React from "react"
import {
  Alert,
  Badge,
  Button,
  Card,
  CellValue,
  Checkbox,
  EmptyState,
  Input,
  Pager,
  Select,
  Table,
  TBody,
  Td,
  Th,
  THead,
  Toolbar,
  Tr,
} from "@supatype/ui"

/** The type of a part: any component that takes the props the default part takes. */
type Part<T extends React.ElementType> = React.ComponentType<React.ComponentPropsWithoutRef<T>>

/**
 * The fixed list of basic parts a table draws with. The table never imports a part: it reads this
 * list from the context, so an app that passes its own set changes every table at once. A part
 * left out of a swap stays the default.
 *
 * This is the table's half of the one set of basic parts the inputs also draw with. The names
 * here are the same as theirs wherever the part is the same, so the two lists can be joined into
 * one interface and one provider.
 */
export interface TableParts {
  Alert: Part<typeof Alert>
  Badge: Part<typeof Badge>
  Button: Part<typeof Button>
  Card: Part<typeof Card>
  CellValue: Part<typeof CellValue>
  Checkbox: Part<typeof Checkbox>
  EmptyState: Part<typeof EmptyState>
  Input: Part<typeof Input>
  Pager: Part<typeof Pager>
  Select: Part<typeof Select>
  Table: Part<typeof Table>
  TBody: Part<typeof TBody>
  Td: Part<typeof Td>
  Th: Part<typeof Th>
  THead: Part<typeof THead>
  Toolbar: Part<typeof Toolbar>
  Tr: Part<typeof Tr>
}

/** The set a table draws with when no provider says otherwise: the `@supatype/ui` parts. */
export const defaultTableParts: TableParts = {
  Alert,
  Badge,
  Button,
  Card,
  CellValue,
  Checkbox,
  EmptyState,
  Input,
  Pager,
  Select,
  Table,
  TBody,
  Td,
  Th,
  THead,
  Toolbar,
  Tr,
}

const TablePartsContext = React.createContext<TableParts>(defaultTableParts)

export interface TablePartsProviderProps {
  /** The parts to use in place of the defaults. Any part left out stays the default. */
  parts: Partial<TableParts>
  children: React.ReactNode
}

/** Gives every table below it another set of basic parts. Pass a module-level object, not a literal in a render. */
export function TablePartsProvider({ parts, children }: TablePartsProviderProps): React.ReactElement {
  const merged = React.useMemo<TableParts>(() => ({ ...defaultTableParts, ...parts }), [parts])
  return <TablePartsContext.Provider value={merged}>{children}</TablePartsContext.Provider>
}

/** The parts the tables below this point draw with. */
export function useTableParts(): TableParts {
  return React.useContext(TablePartsContext)
}
