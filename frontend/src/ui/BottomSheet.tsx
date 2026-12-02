import type { ReactNode } from "react";
import { Modal } from "./Modal";
export function BottomSheet(props: { title: string; close: () => void; children: ReactNode }) {
  return <Modal {...props} sheet />;
}
