import { useEffect, useState } from "react";
import { problem, usePrivateRequest } from "../api/private";
export function PrivateImage({
  url,
  alt,
  revision,
}: {
  url: string | null;
  alt: string;
  revision?: number;
}) {
  const request = usePrivateRequest();
  const [image, setImage] = useState<{ key: string; src: string } | null>(null);
  const [error, setError] = useState("");
  const key = `${url}:${revision ?? ""}`;
  useEffect(() => {
    setError("");
    if (!url || !request) return;
    let src = "";
    const c = new AbortController();
    request(url, { signal: c.signal }, true)
      .then((blob) => {
        if (!c.signal.aborted) {
          src = URL.createObjectURL(blob);
          setImage({ key, src });
        }
      })
      .catch((e) => {
        if (!c.signal.aborted) setError(problem(e));
      });
    return () => {
      c.abort();
      if (src) URL.revokeObjectURL(src);
    };
  }, [key, url, request]);
  if (error) return <p role="alert">{error}</p>;
  return image?.key === key ? <img className="resume-photo" src={image.src} alt={alt} /> : null;
}
