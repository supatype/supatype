// Adapted from shadcn/ui (MIT, see LICENSE-shadcn-ui in this folder).
import { Button, Popover } from "@supatype/ui"
import { useRef, useState } from "react"
import { DayPicker, type ClassNames } from "react-day-picker"

const classNames: Partial<ClassNames> = {
  months: "relative",
  nav: "absolute right-0 top-0 flex gap-1",
  button_previous: "rounded-md p-1 hover:bg-accent focus-visible:outline-2 focus-visible:outline-ring",
  button_next: "rounded-md p-1 hover:bg-accent focus-visible:outline-2 focus-visible:outline-ring",
  chevron: "size-4 fill-current",
  month_caption: "px-2 py-1 text-sm font-medium",
  weekday: "size-9 text-xs font-normal text-muted-foreground",
  day: "size-9 p-0 text-center text-sm",
  day_button: "size-9 rounded-md hover:bg-accent focus-visible:outline-2 focus-visible:outline-ring",
  today: "font-semibold underline",
  selected: "[&>button]:bg-primary [&>button]:text-primary-foreground [&>button:hover]:bg-primary-hover",
  outside: "text-muted-foreground",
  hidden: "invisible",
}

interface DatePickerProps {
  value: Date | undefined
  onChange: (day: Date | undefined) => void
  placeholder: string
}

/** A button that opens a calendar. Picking the chosen day again clears it. */
export function DatePicker({ value, onChange, placeholder }: DatePickerProps) {
  const [open, setOpen] = useState(false)
  const trigger = useRef<HTMLButtonElement>(null)

  return (
    <div className="relative">
      <Button ref={trigger} variant="secondary" size="sm" aria-expanded={open} aria-haspopup="dialog" onClick={() => setOpen(!open)}>
        {value === undefined ? placeholder : value.toLocaleDateString()}
      </Button>
      {open && (
        <Popover role="dialog" aria-label={placeholder} className="left-auto w-max p-3" onDismiss={() => setOpen(false)} returnFocus={trigger}>
          <DayPicker
            mode="single"
            autoFocus
            selected={value}
            classNames={classNames}
            onSelect={(day) => { onChange(day); setOpen(false) }}
          />
        </Popover>
      )}
    </div>
  )
}
