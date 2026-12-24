import { STATUS_LABEL } from "../lib/format";
import type { Status } from "../lib/types";

export function StatusBadge({ status }: { status: Status }) {
  return <span className={`status status-${status}`}>{STATUS_LABEL[status] ?? status}</span>;
}
