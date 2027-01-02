"use client";

import clsx from "clsx";
import { Accessibility, PointerActivationConstraints, PointerSensor } from "@dnd-kit/dom";
import { DragOverlay, type DragDropEventHandlers } from "@dnd-kit/react";
import { isSortable, useSortable } from "@dnd-kit/react/sortable";
import { useId, useRef, useState, type KeyboardEvent, type ReactNode } from "react";

import { kitSlots } from "#web/components/blast-ui/kit/board-slots.ts";
import { DragDropProvider } from "#web/components/ui-libraries/DragDropProvider.tsx";
import { GripIcon } from "../../../Icons.tsx";
import { IconButton } from "../../../kit/IconButton.tsx";
import { KitButton } from "../../../kit/KitButton.tsx";
import styles from "./OrderList.module.css";

const SENSORS = [PointerSensor.configure({
  activationConstraints: () => [new PointerActivationConstraints.Distance({ value: 4 })],
})];

/** One thing the reader puts in order. `end`: a control of its own (a switch). */
export type OrderItem<K extends string> = Readonly<{ id: K; name: string; end?: ReactNode }>;

export type OrderListProps<K extends string> = Readonly<{
  title: string;
  /** The list's spoken name ("Tabs"). */
  label: string;
  /** What one row is ("tab"). */
  noun: string;
  items: readonly OrderItem<K>[];
  onMove: (id: K, to: number) => void;
  /** Back to the starting order. */
  onReset: () => void;
  /** What is said after it ("Tabs reset"). */
  resetWord: string;
  changed: boolean;
}>;

/** A list the reader puts in order by its handles, or with Alt and an arrow key. */
export function OrderList<K extends string>({ title, label, noun, items, onMove, onReset, resetWord, changed }: OrderListProps<K>) {
  const [message, setMessage] = useState("");
  const list = useRef<HTMLOListElement>(null);
  const instructions = useId();
  const move = (item: OrderItem<K>, to: number) => {
    if (to < 0 || to >= items.length || items.indexOf(item) === to) return;
    onMove(item.id, to);
    setMessage(`${item.name} moved to position ${to + 1}`);
  };

  const drop: DragDropEventHandlers["onDragEnd"] = ({ canceled, operation: { source } }) => {
    if (canceled || !isSortable(source)) return;
    const item = items.find(({ id }) => id === source.id);
    if (item) move(item, source.sortable.index);
  };

  const keyDown = (item: OrderItem<K>, index: number, event: KeyboardEvent<HTMLButtonElement>) => {
    if (!event.altKey || (event.key !== "ArrowUp" && event.key !== "ArrowDown")) return;
    event.preventDefault();
    move(item, index + (event.key === "ArrowUp" ? -1 : 1));
    requestAnimationFrame(() => {
      const handle = list.current?.querySelector<HTMLElement>(`[data-tb="${item.id}"] .tb-h`);
      handle?.focus();
      // A handle that kept the focus while its row moved does not scroll by itself.
      handle?.scrollIntoView({ block: "nearest" });
    });
  };

  return (
    <div className={styles.anchor}>
      <div className="tb-hd">
        <strong>{title}</strong>
        <KitButton aria-disabled={!changed} size="sm" variant="text"
          onClick={() => {
            onReset();
            setMessage(resetWord);
          }}>Reset</KitButton>
      </div>
      <DragDropProvider onDragEnd={drop} plugins={(defaults) => defaults.filter((plugin) => plugin !== Accessibility)} sensors={SENSORS}>
        <ol aria-label={label} className="tb-list" ref={list}>
          {items.map((item, index) => (
            <OrderRow index={index} instructions={instructions} item={item} key={item.id}
              onKeyDown={(event) => keyDown(item, index, event)} total={items.length} />
          ))}
        </ol>
        <DragOverlay className={styles.overlay}>
          {(source) => {
            const item = items.find(({ id }) => id === source.id);
            return item ? (
              <div aria-hidden="true" className={clsx("tb-r", styles.lifted)}>
                <span className="tb-h"><GripIcon /></span>
                <span className="tb-n">{item.name}</span>
              </div>
            ) : null;
          }}
        </DragOverlay>
      </DragDropProvider>
      <span className="vh" id={instructions}>Drag, or press Alt and an arrow key, to move this {noun}.</span>
      <span className="vh" role="status">{message}</span>
    </div>
  );
}

function OrderRow({ item: { id, name, end }, index, instructions, onKeyDown, total }: Readonly<{
  item: OrderItem<string>;
  index: number;
  instructions: string;
  onKeyDown: (event: KeyboardEvent<HTMLButtonElement>) => void;
  total: number;
}>) {
  const { handleRef, isDragSource, ref } = useSortable({ id, index });
  return (
    <li className={clsx("tb-r", styles.row, end && styles.ended)} data-drag-source={isDragSource || undefined} data-tb={id} ref={ref}>
      <IconButton aria-describedby={instructions} aria-keyshortcuts="Alt+ArrowUp Alt+ArrowDown"
        aria-label={`Move ${name}, position ${index + 1} of ${total}`} className={clsx(kitSlots.dragHandle, styles.handle)} data-handle=""
        onKeyDown={onKeyDown} ref={handleRef}>
        <GripIcon />
      </IconButton>
      <span className="tb-n">{name}</span>
      {end}
    </li>
  );
}
