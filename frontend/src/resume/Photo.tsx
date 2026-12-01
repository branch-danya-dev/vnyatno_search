import { PrivateImage } from "../ui/PrivateImage";
import type { Summary } from "./model";
export function Photo({
  row,
  published = false,
}: {
  row: Pick<Summary, "id" | "has_photo"> & { revision?: number };
  published?: boolean;
}) {
  return (
    <PrivateImage
      url={row.has_photo ? `/api/v1/${published ? "" : "me/"}resumes/${row.id}/photo` : null}
      revision={row.revision}
      alt="Фотография для резюме"
    />
  );
}
