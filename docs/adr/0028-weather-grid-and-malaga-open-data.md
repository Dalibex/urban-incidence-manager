# ADR-0028: Take the weather of Málaga every 30 minutes on a grid of Open-Meteo, and the districts and neighbourhoods from the Málaga open data portal

- **Status:** Accepted
- **Decision Makers:** Project Team
- **Date:** 2026-11-29
- **Design document:** None
- **Amends:** [ADR-0018](0018-weather-and-traffic-providers.md) (how the weather is taken) and
  [ADR-0009](0009-urban-data-source.md) (the datasets of the portal)

## Context

The final delivery asks for the weather from AEMET or another source, and for chosen open data of
Málaga kept up to date (#326). Two accepted decisions cover part of it:

- **[ADR-0018](0018-weather-and-traffic-providers.md)** takes the weather from Open-Meteo, one
  request per incident, with the *current* conditions a few seconds after the report. The number
  of calls grows with the reports, and an outage longer than `WEATHER_MAX_DELAY` (1 hour) leaves
  the reports of that time without weather for good.
- **[ADR-0009](0009-urban-data-source.md)** names the open data portal of the Ayuntamiento de
  Málaga as the primary source, with OpenStreetMap as the fallback, but chooses no dataset and no
  refresh. It leaves the audit of the catalogue for later. Nothing imports any dataset yet:
  `location.district` and `location.neighborhood` (`V3__incidents_create_incident_tables.sql`)
  stay empty, and #59 is the feature that fills them (RF21).

What #372 and the catalogue audit found:

- **Weather source (#372, measured on 2026-11-21).** AEMET has no value at a point: the nearest
  station to the centre of Málaga is about 8 km away, the state of the sky only exists in the
  municipal forecast, each value takes two requests, its key expires and it answers `429`
  without warning. Open-Meteo gives the value at a point with one request and no key, and it can
  return past instants, up to 92 days back. The final delivery accepts "another source".
- **Open-Meteo resolution (measured on 2026-11-29).** One request with 179 points about 1.5 km
  apart, inside the municipality, returned values from only 18 distinct cells of its models. What
  changes from point to point is mostly the elevation, from 0 to 941 m. In Spain its 15-minute
  data are interpolated from hourly data ([docs](https://open-meteo.com/en/docs)).
- **The portal moved.** The catalogue is at `datosabiertos.malaga.eu`, through its CKAN API
  (`/api/3/action/package_show`). `datos.malaga.eu` answers an HTML page to the same API and file
  paths (checked on 2026-11-29).
- **The portal has the polygons ADR-0009 feared it lacked (checked on 2026-11-28 and 2026-11-29):**
  - *Distrito Municipal* (`sistema-de-informacion-cartografica-distrito-municipal`): 11
    polygons, 560 KB, with `NUMERO` and `NOMBRE`.
  - *Barrio* (`sistema-de-informacion-cartografica-barrio`): 419 polygons, 1.8 MB, with
    `NUMBARRIO` and `NOMBARRIO`.
  - Both are GeoJSON in EPSG:4326 and UTF-8, also published as CSV, SHP, KML and GML. The names
    are in capitals, padded with trailing spaces.
  - The files were last changed on 2026-10-08. A `GET` returns `ETag` and `Last-Modified`, and a
    `GET` with `If-None-Match` answers `304 Not Modified`. A `HEAD` returns neither header.
  - The CKAN date of a dataset (`metadata_modified`) does not follow its files. A file of the
    same portal was regenerated on 2026-11-28 while its dataset still said 2025-12-10.
- **Licence.** The portal labels these datasets "CC BY 4.0", and the same entry links
  CC BY-SA 4.0.

Where does the weather of an incident come from, how often is it taken, and which open data of
Málaga does the backend keep, how and how often?

## Decision

### Weather: Open-Meteo, on a grid of 20 points, every 30 minutes

Open-Meteo stays the only weather source, with no AEMET fallback. What changes from ADR-0018 is
how it is taken: the backend no longer asks for the weather of each incident. It keeps the weather
of a fixed grid over Málaga, and each incident takes the value of its nearest point at the time
of its report. The mapping of ADR-0018, its worker over the `PENDING` contexts, its provenance and
its attribution stay as they are.

- **The grid.** 20 points, 4 to 5 km apart: the points of a lattice of 0.045° that fall inside
  the municipality. A migration seeds them, so they are the same in every environment. Changing
  the grid is a new migration.
- **The extraction.** A scheduled job of the `urbancontext` module runs every
  `WEATHER_GRID_INTERVAL` (30 minutes). It sends **one request** with all the points:
  `GET /v1/forecast` with `minutely_15=weather_code,wind_speed_10m,precipitation`, in UTC. These
  are the same three values ADR-0018 takes, with the same units.
  - The request covers the 15-minute steps from the last stored step up to now, and never more
    than `WEATHER_MAX_DELAY` back. A run that fails is made up by the next one that succeeds, so
    a context gets its weather after an outage of up to about 5 hours 20 minutes
    (`WEATHER_MAX_DELAY`, less one interval and half a step).
  - Each value is stored by point and step, with the instant of the step and the instant the run
    asked Open-Meteo for it. Writing the same point and step again replaces it, so two runs leave
    one reading. A later run may replace a step with a newer value of the model, but a run that
    asked earlier and finishes later never replaces the value of a run that asked after it.
  - Steps in the future are not stored.
- **The weather of an incident.** The worker over the `PENDING` contexts of ADR-0018 stays, but
  it no longer calls Open-Meteo. For each context it takes, from the database, the grid point
  nearest to the incident and the step nearest to `reported_at`.
  - If that reading exists, the context becomes `COMPLETE`, with the mapping of ADR-0018 (WMO code
    to `weather`, and WINDY from 40 km/h). Its values are copied to the incident's
    `external_observation` rows, so a later run that replaces the step does not change them.
  - The `observation_instant` of each value is the instant of the step, and its `ingestion_date`
    the instant the run of the grid asked Open-Meteo for it.
  - An incident farther than 6 km from every point gets no weather: the grid does not stand for
    it. No position inside the municipality is farther than 5.63 km from its nearest point
    (measured on a sample every 0.005°, #451).
- **Attribution and terms:** as in ADR-0018: "Weather data by Open-Meteo.com", CC BY 4.0, and the
  limits of the free API for non-commercial use.

| What happens | `urban_context.status` |
|---|---|
| The nearest point has a reading for the step of the report, with a code of the mapping table | `COMPLETE` |
| That reading is not stored yet: the next run of the grid has not come, or Open-Meteo is down | Stays `PENDING` |
| No reading came before `WEATHER_MAX_DELAY` from the report | `UNAVAILABLE` |
| The reading has no code, and its step is the newest one stored: the next run of the grid asks for that step again | Stays `PENDING` |
| The reading has no code, and a newer step is stored: that step is never asked for again | `UNAVAILABLE` |
| The reading has a code outside the table | `UNAVAILABLE` |
| The incident is farther than 6 km from every point of the grid | `UNAVAILABLE` |

A run of the grid that fails (timeout, no network, `429`, `5xx`, another `4xx` or a body it
cannot read) stores nothing and writes the cause to the log. The contexts wait for the next run,
so the weather no longer uses `ERROR`. The value stays in `UrbanContextStatus` and in the
contract: the contexts already stored with `ERROR` keep it.

**During an outage** the job neither stops nor checks more often. Each run, every 30 minutes,
still sends its one request with its timeout, so an outage costs at most 48 failed calls a day,
and the first run that gets an answer is how the backend notices that Open-Meteo is back. There
is no separate check and no retry within a run. The worker of the contexts calls nothing, so it
adds no calls either.

**Calls.** 48 runs a day of 20 points. The terms of Open-Meteo do not say how a request with
several points is counted; if each point is one call, it is 960 calls a day, about 10 % of the free
limit, whatever the number of reports.

### Districts and neighbourhoods: the polygons of the portal, kept in PostGIS

- **The datasets:** *Distrito Municipal* and *Barrio*, the GeoJSON files in EPSG:4326. No other
  dataset of the portal is taken now; a new one comes with its own decision.
- **The load.** The `urbancontext` module downloads both files through its Open Data Málaga
  adapter and hands them to `geospatial`, which keeps them in two PostGIS tables. Each polygon keeps
  its number and name, trimmed, and each file keeps its source URL, its `Last-Modified`, its `ETag`,
  a SHA-256 hash of its content, the instant it was loaded and the instant of its last successful
  check.
  - **When.** At startup, if the tables are empty, and then every `OPEN_DATA_REFRESH_INTERVAL` (7
    days). While the tables are empty, it tries again every hour.
  - **Only what changed.** Each check is a `GET` with `If-None-Match`. A `304`, or a new file with
    the same hash, changes no polygon and only records the successful check.
  - **Checked before it is used.** A file must be a `FeatureCollection` in EPSG:4326 whose
    features are a `Polygon` or a `MultiPolygon` (both files have at least one `MultiPolygon`),
    each with its number and its name, and with at least half the features of the copy in use.
    Otherwise it is rejected, the copy in use stays, and the cause goes to the log.
  - **One copy.** A new file replaces the old one in one transaction, and two checks at the same
    time leave one copy.
- **The district of an incident.** In the transaction that creates the incident, `geospatial`
  finds the district and the neighbourhood that cover its position, in the local tables. The report
  calls no external source.
  - The location keeps a `district_status`, as it keeps `address_status`, so an empty district is
    never ambiguous, with the values of `address_status`: `AVAILABLE` when a polygon covers the
    position, `OUTSIDE_AREA` when none does (outside Málaga), and `PENDING` when there is no copy
    of the polygons yet. `UNAVAILABLE` is not needed: the polygons are local. The report is
    accepted in all three.
  - After each load, the `PENDING` locations are resolved. A load never changes a district
    already set, so a new boundary does not rewrite the past.
  - #59 builds it, with the screens that show and filter by district.
- **Attribution:** the apps credit "Ayuntamiento de Málaga, datosabiertos.malaga.eu" where they
  show a district or a neighbourhood. The portal labels the licence CC BY 4.0 but links
  CC BY-SA 4.0. The backend follows the stricter of the two: it credits the source, and it does
  not publish the polygons.

### What it needs in the deployment

- The egress proxy (`egress-proxy/squid.conf`) lets the backend reach `datosabiertos.malaga.eu`,
  besides `api.open-meteo.com` and `nominatim.openstreetmap.org`.
- New environment variables, with defaults ([ADR-0011](0011-deployment-12factor.md)), and the
  ones of ADR-0018 that change:

  | Variable | Default | Meaning |
  |---|---|---|
  | `WEATHER_GRID_INTERVAL` | `PT30M` | New. Time between two runs of the grid |
  | `WEATHER_MAX_DELAY` | `PT6H`, was `PT1H` | How long a context waits for its reading, and how far back a run makes up missed steps |
  | `WEATHER_ENRICHMENT_INTERVAL` | `PT30S` | Unchanged. It now only reads the database |
  | `WEATHER_ENRICHMENT_BATCH_SIZE` | `20` | Unchanged. It no longer caps any calls |
  | `OPEN_DATA_BASE_URL` | `https://datosabiertos.malaga.eu` | New. Base URL of the portal, so the tests point to a fake server |
  | `OPEN_DATA_REFRESH_INTERVAL` | `P7D` | New. Time between two checks of the polygons |
  | `OPEN_DATA_TIMEOUT` | `PT30S` | New. Connection and read timeout of each download |
  | `OPEN_DATA_PROXY` | empty: direct calls | New. HTTP forward proxy of the downloads; the deployment Compose fixes it to `http://egress-proxy:3128` |

  `WEATHER_ENRICHMENT_ENABLED` turns off both the grid and the worker, and `OPEN_METEO_BASE_URL`,
  `OPEN_METEO_TIMEOUT` and `OPEN_METEO_PROXY` stay as they are.

Traffic is not part of this decision: it stays in [ADR-0024](0024-traffic-provider.md).

## Considered Options

**Weather source:**

- **Open-Meteo only.** A value at a point, one request, no key, and past instants. Selected.
- **AEMET only.** Official, but with no value at a point, two requests per value, a key that
  expires and unexpected `429` (#372).
- **AEMET first, with Open-Meteo as the fallback.** It follows the request word for word, but two
  sources with values that mean different things, two keys or hosts and two mappings.

**How the weather is taken:**

- **One request per incident**, as built (ADR-0018). The value of the exact point, a few seconds
  after the report, but the calls grow with the reports, and an outage longer than one hour loses
  the weather of those reports.
- **A grid every hour.** Half the calls (480 a day), but an incident waits up to an hour and a
  quarter for its weather.
- **A grid every 30 minutes.** Selected: the calls stay fixed whatever the reports, an outage of
  up to about 5 hours 20 minutes is made up, and the wait is at most about 45 minutes.

**Points of the grid** (measured on 2026-11-29 against the 179 points, over 48 hours without rain;
the temperature only measures how much the grid loses, it is not stored):

| Points | Calls a day, every 30 minutes | Temperature, p95 | Temperature, p95 below 150 m | Wind, p95 | Same WMO code |
|---|---|---|---|---|---|
| 46 | 2,208 | 1.8 °C | 1.6 °C | 2.7 km/h | 98.3 % |
| **20** | **960** | **2.1 °C** | **1.8 °C** | **2.6 km/h** | **97.9 %** |
| 11 | 528 | 2.3 °C | 2.1 °C | 3.1 km/h | 97.3 % |

20 points are selected: more than doubling them barely improves the values, because behind them
there are only 18 cells of the models, and with 11 points the wind in the low, urban part gets
worse (p95 4.8 km/h, against 2.1 km/h with 20 points).

**District and neighbourhood:**

- **The polygons of the portal, resolved locally in the report's transaction.** Exact, and the
  district is there as soon as the incident exists, for its filters. Selected.
- **Resolved after the report by a worker**, like the address. It would also work, but the
  district would appear later, and nothing slow needs to wait: the query is local.
- **Centroids from OpenStreetMap** (the fallback of ADR-0009). Less exact, and no longer needed:
  the portal has the polygons.
- **Calling the portal while reporting.** An outage of the portal would delay or break the report
  (RF26).

**Refresh of the polygons:**

- **Every week, with `If-None-Match`.** Selected: the boundaries change rarely (last on
  2026-10-08), and a check without changes downloads nothing.
- **Every day.** Seven times the checks for data that change a few times a year.
- **Once, in a migration.** Never up to date, which the final delivery asks for.
- **Following the CKAN date of the dataset.** It does not follow the files, as the audit showed.

## Consequences

- **Positives:**
  - The calls to Open-Meteo are fixed, about 960 a day, and do not grow with the reports. The
    worker of the contexts only reads the database.
  - An outage of Open-Meteo of up to about 5 hours 20 minutes costs no weather: the next run
    makes it up.
  - Every incident inside Málaga gets its district and neighbourhood from the official polygons,
    without any external call during the report.
  - The polygons are downloaded only when they change, and a broken or partial file never
    replaces a good copy.
- **Negatives:**
  - The weather appears up to about 45 minutes after the report, instead of seconds.
  - The value is that of the nearest grid point, not of the exact position: a difference in the
    temperature of 2.1 °C at the p95 and 4.9 °C at most, and 2.1 % of the hours with another WMO
    code, over 48 hours without rain. The rain was not measured.
  - The grid costs its calls even on a day without reports.
  - An incident more than 6 km from the grid, outside Málaga, no longer gets the weather it gets
    today.
  - A new external host for the egress proxy, two new tables, a new column in `location` and a
    polygon query in the report's transaction.
  - The licence of the polygons is ambiguous until the portal fixes it.
  - Incidents reported before this change keep their weather from ADR-0018.

## How it will be evaluated

- **Metric:**
  - the share of the incidents inside Málaga, reported while Open-Meteo answers, whose context is
    `COMPLETE`, and the time from `reported_at` to `captured_at`, on the demo machine with the
    `demo` dataset and the real Open-Meteo;
  - the calls to Open-Meteo a day, from the adapter's metrics;
  - the WMO code and the precipitation of the nearest grid point against the exact point, on the
    measurement above, repeated on a day with rain;
  - the share of incidents inside the municipality with a district and a neighbourhood, and the
    time since the last successful check of the polygons;
  - the time of the district and neighbourhood query, over the 419 neighbourhoods, and the p95
    of `POST /incidents` in the spike of reports of the load tests
    (`backend/load-tests/practice/exp3-spike.js`, [ADR-0023](0023-load-test-observability.md)),
    with the same dataset and load, run with and without that query.
- **Threshold:**
  - at least 90 % `COMPLETE` within 45 minutes of the report;
  - fewer than 1,500 calls a day (15 % of the free limit), counted on days when Open-Meteo
    answers;
  - the same WMO code in at least 95 % of the hours, rain included;
  - every incident inside the municipality has its district and its neighbourhood once there is a
    copy, and the last successful check is never older than the refresh interval plus one day
    without a log entry saying why;
  - the query takes under 10 ms (median, warm cache), and the p95 of the report in that
    experiment grows by less than 10 % against the run without it.
- **Review:** after the measurement on a day with rain, at the first month on the demo machine,
  and when traffic is decided ([ADR-0024](0024-traffic-provider.md)). If the WMO code misses its
  threshold, the grid gets more points; if the 45 minutes are missed, the interval is shortened
  within the free limit.

QA-2 in the [architecture overview](../architecture.md) covers the outage of a source.

## Links Related

- [ADR-0009: Use OpenData from Málaga as primary urban data source with OSM fallback](0009-urban-data-source.md) (amended by this ADR)
- [ADR-0018: Use Open-Meteo for the weather of an incident, enriched after the report with no cache](0018-weather-and-traffic-providers.md) (amended by this ADR)
- [ADR-0003: Use PostGIS for geo-spatial data](0003-geospatial-data-management.md)
- [ADR-0010: Start with a modular monolith](0010-modular-monolith.md)
- [ADR-0011: Deploy with docker-compose and 12-factor configuration](0011-deployment-12factor.md)
- [ADR-0022: Add Redis only when a measurement or a second replica asks for it](0022-redis-from-measurements.md)
- [ADR-0024: Use TomTom Traffic Flow for the traffic level of an incident](0024-traffic-provider.md) (*Proposed*)
- Issue #348 (this decision); the comparison of the weather sources in #372; the districts in #59
- C4 model: external systems `Open-Meteo` and `Open Data Málaga`, used by the `urbancontext`
  component
- Open-Meteo: https://open-meteo.com/en/docs, terms https://open-meteo.com/en/terms and limits
  https://open-meteo.com/en/pricing
- Open data of Málaga: https://datosabiertos.malaga.eu/

## Amendments

- **Early December 2026** ([#509](https://github.com/Dalibex/urban-incidence-manager/issues/509)).
  The decision does not change. The statement of the final delivery names AEMET, so the team asked
  the client whether Open-Meteo could be used instead, and the client accepted it. Open-Meteo stays
  the only weather source, with no AEMET adapter, key or fallback.
