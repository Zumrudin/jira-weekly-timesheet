from pathlib import Path
from xml.etree import ElementTree
from zipfile import ZIP_DEFLATED, ZipFile

root = Path(__file__).resolve().parent
resources = root / "resources"
descriptor = ElementTree.parse(resources / "atlassian-plugin.xml")
ElementTree.parse(resources / descriptor.find("gadget").attrib["location"])
version = descriptor.findtext("plugin-info/version")
artifact = root / "dist" / f"weekly-timesheet-{version}.jar"
artifact.parent.mkdir(exist_ok=True)
with ZipFile(artifact, "w", ZIP_DEFLATED) as jar:
    for path in sorted(resources.rglob("*")):
        if path.is_file():
            jar.write(path, path.relative_to(resources))
print(artifact)
