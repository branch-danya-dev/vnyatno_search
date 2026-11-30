import { PrivateImage } from "../ui/PrivateImage";
import type { Summary } from "./model";
export function Photo({ row }: { row: Summary }) {
  return (
    <PrivateImage
      url={row.has_photo ? `/api/v1/me/resumes/${row.id}/photo` : null}
      revision={row.revision}
      alt="Фотография для резюме"
    />
  );
}
