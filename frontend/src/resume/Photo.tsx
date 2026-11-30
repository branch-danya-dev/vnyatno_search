import { useEffect, useState } from "react";
import { problem, type ResumeClient } from "./api";
import type { Summary } from "./model";
export function Photo({ api, row }: { api: ResumeClient; row: Summary }) {
  const [src, setSrc] = useState("");
  const [error, setError] = useState("");
  const { id, has_photo: hasPhoto, revision } = row;
  // biome-ignore lint/correctness/useExhaustiveDependencies: Replacing the photo changes the resume revision, including when hasPhoto stays true.
  useEffect(() => {
    setSrc("");
    setError("");
    if (!hasPhoto) return;
    const c = new AbortController();
    let url = "";
    api
      .photo(id, c.signal)
      .then((blob) => {
        if (!c.signal.aborted) {
          url = URL.createObjectURL(blob);
          setSrc(url);
        }
      })
      .catch((e) => {
        if (!c.signal.aborted) setError(problem(e));
      });
    return () => {
      c.abort();
      if (url) URL.revokeObjectURL(url);
    };
  }, [api, id, hasPhoto, revision]);
  if (error) return <p role="alert">{error}</p>;
  return src ? <img className="resume-photo" src={src} alt="Фотография для резюме" /> : null;
}
