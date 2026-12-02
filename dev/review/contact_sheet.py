"""Make a compact preview of the full-size screenshots stored beside it."""

import base64
import textwrap
from pathlib import Path

from PIL import Image, ImageOps


def main():
    folder = Path("/evidence")
    screens = ("search", "additional-resume", "profile-primary", "upload")
    tile = (220, 476)
    sheet = Image.new("RGB", (tile[0] * len(screens), tile[1] * 2), "#929892")
    for row, theme in enumerate(("light", "dark")):
        for column, screen in enumerate(screens):
            with Image.open(folder / f"{theme}-{screen}.png") as source:
                sheet.paste(ImageOps.contain(source, tile), (column * tile[0], row * tile[1]))
    path = folder / "components.jpg"
    sheet.save(path, quality=80, optimize=True)
    # A small inline preview is available to PR reviewers reading CI via the API.
    print("::group::Component preview (JPEG)")
    encoded = base64.b64encode(path.read_bytes()).decode()
    for chunk in textwrap.wrap(encoded, width=4096):
        print("PREVIEW_JPEG " + chunk)
    print("::endgroup::")


if __name__ == "__main__":
    main()
