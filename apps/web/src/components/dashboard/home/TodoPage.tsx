"use client";

import { PageHeader } from "@/components/ui/Controls";
import { TableRowsSkeleton } from "@/components/ui/Skeleton";
import type { Go } from "../nav";
import { Card, GRID, TodoList } from "./shared";
import type { Todo } from "./todo";

export function TodoPage({ supplier, loading, todo, go }: { supplier: boolean; loading: boolean; todo: Todo | null; go: Go }) {
  return (
    <div className="space-y-6">
      <PageHeader
        title="To do"
        description={supplier ? "Everything your clients and buyers are waiting for. Select a line to open it." : "Everything about your vendors that needs you. Select a line to open it."}
      />
      {!todo ? (
        loading && <TableRowsSkeleton rows={4} cols={2} />
      ) : (
        <div className={GRID}>
          <Card title="Needs you" hint="Most urgent first" size="wide">
            {todo.needed.length ? <TodoList items={todo.needed} go={go} /> : <p className="py-3 text-[14px] text-[#546174]">Nothing for you to do</p>}
          </Card>
          <Card title="Waiting for others" hint={supplier ? "Your clients have to act on these" : "Your vendors have to act on these"} size="side">
            {todo.waiting.length ? <TodoList stacked items={todo.waiting} go={go} /> : <p className="py-3 text-[14px] text-[#546174]">Nobody owes you an answer</p>}
          </Card>
        </div>
      )}
    </div>
  );
}
