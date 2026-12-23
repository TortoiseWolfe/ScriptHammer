"""Independent truth for the placement test: PROJ, not our TypeScript.

Takes points in the measured frame (X = UTM 16N easting - 654184,
Z = 3879184 - northing, NAD83(2011)) and converts them to the datum the web
map uses (ITRF2014, which WGS 84 G1762/G2139 follows to a few centimetres)
with the EPSG time-dependent Helmert that PROJ ships.

Its output is tests/fixtures/survey-truth.json, which
src/lib/survey-placement.test.ts compares the viewers' placement against.
The points are the laser-frame check points from the downtown merge plan.

To rewrite the fixture, from the repo root:

    docker run --rm -v "$PWD/scripts/twin:/s:ro" python:3.12-slim sh -c \
      'pip install -q pyproj==3.8.0 && python /s/survey-truth.py' \
      > tests/fixtures/survey-truth.json
"""

import json
import math

import pyproj
from pyproj import CRS, Proj, Transformer
from pyproj.transformer import TransformerGroup

E0, N0 = 654184.0, 3879184.0
EPOCH = 2025.3  # the April 2025 laser flight

POINTS = {
    "origin": (0.0, 0.0),
    "luptonDoor": (53.97, -88.46),
    "republicCentre": (-245.6, -542.6),
    "maclellan": (-131.0, -447.3),
    "volunteerLife": (155.0, -260.4),
    "readHouse": (-148.1, -273.2),
    "oceanJourney": (-75.7, -1380.1),
}

to_nad83 = Transformer.from_crs("EPSG:26916", "EPSG:4269", always_xy=True)

# NAD83(2011) 3D -> ITRF2014 3D: the time-dependent Helmert.
group = TransformerGroup("EPSG:6319", "EPSG:7912", always_xy=True)
datum = group.transformers[0]

out = {
    "tool": f"pyproj {pyproj.__version__}, PROJ {pyproj.proj_version_str}",
    "epoch": EPOCH,
    "datumStep": datum.description,
    "datumPipeline": datum.definition,
    "points": {},
}

for name, (x, z) in POINTS.items():
    e, n = E0 + x, N0 - z
    lon83, lat83 = to_nad83.transform(e, n)
    lon, lat, _h, _t = datum.transform(lon83, lat83, 150.0, EPOCH)
    mlat = 111132.92 - 559.82 * math.cos(2 * math.radians(lat))
    mlon = 111412.84 * math.cos(math.radians(lat))
    out["points"][name] = {
        "x": x,
        "z": z,
        "lon": round(lon, 8),
        "lat": round(lat, 8),
        "shiftEastM": round((lon - lon83) * mlon, 3),
        "shiftNorthM": round((lat - lat83) * mlat, 3),
    }

factors = Proj("EPSG:26916").get_factors(*to_nad83.transform(E0, N0))
out["gridConvergenceDeg"] = factors.meridian_convergence
out["pointScale"] = factors.meridional_scale

print(json.dumps(out, indent=2))
