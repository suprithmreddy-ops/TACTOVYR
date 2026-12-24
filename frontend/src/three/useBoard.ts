import { useEffect, useRef, useState } from "react";
import { Board } from "./board";

/** Create a board inside the returned element and free it on unmount. `failed` is set when WebGL cannot start. */
export function useBoard() {
  const host = useRef<HTMLDivElement>(null);
  const [board, setBoard] = useState<Board | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!host.current) return;
    let b: Board;
    try {
      b = new Board(host.current);
    } catch {
      setFailed(true);
      return;
    }
    setBoard(b);
    return () => {
      b.dispose();
      setBoard(null);
    };
  }, []);
  return { host, board, failed };
}
