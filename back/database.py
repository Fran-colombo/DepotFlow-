from sqlalchemy import create_engine, event, inspect, text
from sqlalchemy.orm import sessionmaker
from sqlalchemy.ext.declarative import declarative_base
import os
from pathlib import Path
from dotenv import load_dotenv

load_dotenv()

BASE_DIR = Path(__file__).resolve().parent
PROJECT_ROOT = BASE_DIR.parent


def _default_db_path() -> Path:
    # Docker volume mount (see docker-compose)
    docker_path = Path("/app/shed_data/shed.db")
    if Path("/app/shed_data").is_dir() or os.getenv("DOCKER", "").lower() in ("1", "true"):
        return docker_path
    return PROJECT_ROOT / "shed_data" / "shed.db"


DB_PATH = Path(os.getenv("DB_PATH", str(_default_db_path()))).resolve()
DB_PATH.parent.mkdir(parents=True, exist_ok=True)

SQLALCHEMY_DATABASE_URL = os.getenv(
    "DATABASE_URL",
    f"sqlite:///{DB_PATH.as_posix()}",
)

connect_args = {}
if SQLALCHEMY_DATABASE_URL.startswith("sqlite"):
    connect_args = {"check_same_thread": False, "timeout": 5}

engine = create_engine(SQLALCHEMY_DATABASE_URL, connect_args=connect_args)
SessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)


if SQLALCHEMY_DATABASE_URL.startswith("sqlite"):
    @event.listens_for(engine, "connect")
    def _set_sqlite_pragmas(dbapi_connection, _connection_record):
        cursor = dbapi_connection.cursor()
        cursor.execute("PRAGMA foreign_keys=ON")
        cursor.execute("PRAGMA journal_mode=WAL")
        cursor.execute("PRAGMA busy_timeout=5000")
        cursor.close()

Base = declarative_base()


def get_db():
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()


def _column_exists(table_name: str, column_name: str) -> bool:
    inspector = inspect(engine)
    if table_name not in inspector.get_table_names():
        return False
    return any(col["name"] == column_name for col in inspector.get_columns(table_name))


def ensure_zone_schema():
    """Apply additive schema changes create_all cannot do on existing SQLite tables."""
    if not SQLALCHEMY_DATABASE_URL.startswith("sqlite"):
        return

    with engine.begin() as conn:
        conn.execute(text("""
            CREATE TABLE IF NOT EXISTS zones (
                id INTEGER NOT NULL PRIMARY KEY,
                name VARCHAR NOT NULL,
                shed_id INTEGER NOT NULL,
                FOREIGN KEY(shed_id) REFERENCES sheds (id),
                CONSTRAINT uq_zone_shed_name UNIQUE (shed_id, name)
            )
        """))
        conn.execute(text(
            "CREATE INDEX IF NOT EXISTS ix_zones_id ON zones (id)"
        ))
        conn.execute(text(
            "CREATE INDEX IF NOT EXISTS ix_zones_name ON zones (name)"
        ))

    if not _column_exists("items", "zone_id"):
        with engine.begin() as conn:
            conn.execute(text("ALTER TABLE items ADD COLUMN zone_id INTEGER REFERENCES zones(id)"))

    if not _column_exists("movements", "from_zone_id"):
        with engine.begin() as conn:
            conn.execute(text(
                "ALTER TABLE movements ADD COLUMN from_zone_id INTEGER REFERENCES zones(id)"
            ))

    if not _column_exists("movements", "to_zone_id"):
        with engine.begin() as conn:
            conn.execute(text(
                "ALTER TABLE movements ADD COLUMN to_zone_id INTEGER REFERENCES zones(id)"
            ))

    if not _column_exists("observations", "observed_by"):
        with engine.begin() as conn:
            conn.execute(text(
                "ALTER TABLE observations ADD COLUMN observed_by VARCHAR"
            ))

    if _column_exists("historal", "id") and not _column_exists("historal", "note"):
        with engine.begin() as conn:
            conn.execute(text("ALTER TABLE historal ADD COLUMN note VARCHAR"))

    if not _column_exists("historal", "hideFromHistorial"):
        with engine.begin() as conn:
            conn.execute(text(
                "ALTER TABLE historal ADD COLUMN hideFromHistorial BOOLEAN DEFAULT 0"
            ))
            conn.execute(text("""
                UPDATE historal
                SET hideFromHistorial = 1
                WHERE id IN (
                    SELECT r.id
                    FROM historal AS r
                    INNER JOIN historal AS t
                        ON t.itemId = r.itemId
                        AND t.action = 'traslado'
                        AND t.amountRetired = r.amountRetired
                        AND t.place LIKE '% → ' || r.place
                    WHERE r.action = 'retiro'
                      AND IFNULL(r.hideFromHistorial, 0) = 0
                )
            """))

    if not _column_exists("users", "phone"):
        with engine.begin() as conn:
            conn.execute(text("ALTER TABLE users ADD COLUMN phone VARCHAR"))

    if not _column_exists("items", "image_filename"):
        with engine.begin() as conn:
            conn.execute(text("ALTER TABLE items ADD COLUMN image_filename VARCHAR"))

    if not _column_exists("users", "telegram_id"):
        with engine.begin() as conn:
            conn.execute(text("ALTER TABLE users ADD COLUMN telegram_id VARCHAR"))

    if not _column_exists("users", "telegram_link_token"):
        with engine.begin() as conn:
            conn.execute(text("ALTER TABLE users ADD COLUMN telegram_link_token VARCHAR"))

    if not _column_exists("users", "telegram_link_expires"):
        with engine.begin() as conn:
            conn.execute(text("ALTER TABLE users ADD COLUMN telegram_link_expires DATETIME"))

def ensure_inventory_schema():
    """Additive columns and tables for unit codes and editable categories."""
    if not SQLALCHEMY_DATABASE_URL.startswith("sqlite"):
        return

    with engine.begin() as conn:
        conn.execute(text("""
            CREATE TABLE IF NOT EXISTS categories (
                id INTEGER NOT NULL PRIMARY KEY,
                name VARCHAR NOT NULL,
                label VARCHAR NOT NULL,
                sort_order INTEGER NOT NULL DEFAULT 0,
                active BOOLEAN NOT NULL DEFAULT 1,
                is_consumable BOOLEAN NOT NULL DEFAULT 0,
                seed_key VARCHAR,
                CONSTRAINT uq_categories_name UNIQUE (name),
                CONSTRAINT uq_categories_seed_key UNIQUE (seed_key)
            )
        """))
        conn.execute(text(
            "CREATE INDEX IF NOT EXISTS ix_categories_id ON categories (id)"
        ))
        conn.execute(text(
            "CREATE INDEX IF NOT EXISTS ix_categories_name ON categories (name)"
        ))
        conn.execute(text("""
            CREATE TABLE IF NOT EXISTS obras (
                id INTEGER NOT NULL PRIMARY KEY,
                name VARCHAR NOT NULL,
                active BOOLEAN NOT NULL DEFAULT 1,
                stage VARCHAR NOT NULL DEFAULT 'trabajando',
                CONSTRAINT uq_obras_name UNIQUE (name)
            )
        """))
        conn.execute(text(
            "CREATE INDEX IF NOT EXISTS ix_obras_name ON obras (name)"
        ))
        conn.execute(text("""
            CREATE TABLE IF NOT EXISTS empleados (
                id INTEGER NOT NULL PRIMARY KEY,
                name VARCHAR NOT NULL,
                active BOOLEAN NOT NULL DEFAULT 1,
                CONSTRAINT uq_empleados_name UNIQUE (name)
            )
        """))
        conn.execute(text(
            "CREATE INDEX IF NOT EXISTS ix_empleados_name ON empleados (name)"
        ))
        conn.execute(text("""
            CREATE TABLE IF NOT EXISTS item_units (
                id INTEGER NOT NULL PRIMARY KEY,
                item_id INTEGER NOT NULL,
                code VARCHAR NOT NULL,
                status VARCHAR NOT NULL DEFAULT 'en_stock',
                created_at DATETIME NOT NULL,
                consumed_at DATETIME,
                FOREIGN KEY(item_id) REFERENCES items (id),
                CONSTRAINT uq_item_units_code UNIQUE (code)
            )
        """))
        conn.execute(text(
            "CREATE INDEX IF NOT EXISTS ix_item_units_item_id ON item_units (item_id)"
        ))
        conn.execute(text(
            "CREATE INDEX IF NOT EXISTS ix_item_units_code ON item_units (code)"
        ))
        conn.execute(text(
            "CREATE INDEX IF NOT EXISTS ix_item_units_status ON item_units (status)"
        ))
        conn.execute(text("""
            CREATE TABLE IF NOT EXISTS history_units (
                id INTEGER NOT NULL PRIMARY KEY,
                history_id INTEGER NOT NULL,
                unit_id INTEGER NOT NULL,
                amount INTEGER,
                FOREIGN KEY(history_id) REFERENCES historal (id),
                FOREIGN KEY(unit_id) REFERENCES item_units (id)
            )
        """))
        conn.execute(text(
            "CREATE INDEX IF NOT EXISTS ix_history_units_history_id ON history_units (history_id)"
        ))
        conn.execute(text(
            "CREATE INDEX IF NOT EXISTS ix_history_units_unit_id ON history_units (unit_id)"
        ))
        conn.execute(text("""
            CREATE TABLE IF NOT EXISTS unit_depot_zones (
                id INTEGER NOT NULL PRIMARY KEY,
                unit_id INTEGER NOT NULL,
                zone_id INTEGER NOT NULL,
                quantity INTEGER NOT NULL DEFAULT 0,
                FOREIGN KEY(unit_id) REFERENCES item_units (id),
                FOREIGN KEY(zone_id) REFERENCES zones (id)
            )
        """))
        conn.execute(text(
            "CREATE INDEX IF NOT EXISTS ix_unit_depot_zones_unit_id ON unit_depot_zones (unit_id)"
        ))
        conn.execute(text("""
            CREATE TABLE IF NOT EXISTS item_depot_zones (
                id INTEGER NOT NULL PRIMARY KEY,
                item_id INTEGER NOT NULL,
                zone_id INTEGER NOT NULL,
                quantity INTEGER NOT NULL DEFAULT 0,
                FOREIGN KEY(item_id) REFERENCES items (id),
                FOREIGN KEY(zone_id) REFERENCES zones (id)
            )
        """))
        conn.execute(text(
            "CREATE INDEX IF NOT EXISTS ix_item_depot_zones_item_id ON item_depot_zones (item_id)"
        ))
        conn.execute(text(
            "CREATE UNIQUE INDEX IF NOT EXISTS uq_item_depot_zone ON item_depot_zones (item_id, zone_id)"
        ))
        conn.execute(text("""
            CREATE TABLE IF NOT EXISTS roturas (
                id INTEGER NOT NULL PRIMARY KEY,
                unit_id INTEGER NOT NULL,
                damage_note VARCHAR,
                repair_note VARCHAR,
                fix_note VARCHAR,
                broken_at DATETIME NOT NULL,
                fixed_at DATETIME,
                FOREIGN KEY(unit_id) REFERENCES item_units (id)
            )
        """))
        conn.execute(text(
            "CREATE INDEX IF NOT EXISTS ix_roturas_unit_id ON roturas (unit_id)"
        ))
        conn.execute(text("""
            CREATE TABLE IF NOT EXISTS transportes (
                id INTEGER NOT NULL PRIMARY KEY,
                kind VARCHAR NOT NULL,
                name VARCHAR NOT NULL,
                plate VARCHAR,
                image_filename VARCHAR,
                last_service_at DATETIME,
                last_service_km INTEGER,
                next_service_km INTEGER,
                current_km INTEGER,
                is_broken BOOLEAN NOT NULL DEFAULT 0,
                damage_note VARCHAR,
                in_repair BOOLEAN NOT NULL DEFAULT 0
            )
        """))
        conn.execute(text(
            "CREATE UNIQUE INDEX IF NOT EXISTS ix_transportes_plate ON transportes (plate)"
        ))
        conn.execute(text(
            "CREATE INDEX IF NOT EXISTS ix_transportes_kind ON transportes (kind)"
        ))
        conn.execute(text("""
            CREATE TABLE IF NOT EXISTS transporte_usos (
                id INTEGER NOT NULL PRIMARY KEY,
                transport_id INTEGER NOT NULL,
                cart_id INTEGER,
                person VARCHAR NOT NULL,
                left_at DATETIME NOT NULL,
                returned_at DATETIME,
                km INTEGER,
                external_vehicle VARCHAR,
                obra VARCHAR,
                FOREIGN KEY(transport_id) REFERENCES transportes (id),
                FOREIGN KEY(cart_id) REFERENCES transportes (id)
            )
        """))
        conn.execute(text(
            "CREATE INDEX IF NOT EXISTS ix_transporte_usos_transport_id ON transporte_usos (transport_id)"
        ))
        conn.execute(text("""
            CREATE TABLE IF NOT EXISTS transporte_multas (
                id INTEGER NOT NULL PRIMARY KEY,
                transport_id INTEGER NOT NULL,
                occurred_at DATETIME NOT NULL,
                person VARCHAR NOT NULL,
                paid BOOLEAN NOT NULL DEFAULT 0,
                use_id INTEGER,
                image_filename VARCHAR,
                status VARCHAR NOT NULL DEFAULT 'a_pagar',
                amount INTEGER,
                voluntary BOOLEAN,
                acta VARCHAR,
                infraccion VARCHAR,
                lugar_infraccion VARCHAR,
                municipal_section VARCHAR,
                issued_at DATETIME,
                due_at DATETIME,
                consulted_at DATETIME,
                claim_reason VARCHAR,
                FOREIGN KEY(transport_id) REFERENCES transportes (id),
                FOREIGN KEY(use_id) REFERENCES transporte_usos (id)
            )
        """))
        conn.execute(text(
            "CREATE INDEX IF NOT EXISTS ix_transporte_multas_transport_id ON transporte_multas (transport_id)"
        ))
        if _column_exists("transporte_multas", "id") and not _column_exists("transporte_multas", "image_filename"):
            conn.execute(text("ALTER TABLE transporte_multas ADD COLUMN image_filename VARCHAR"))
        if _column_exists("transporte_multas", "id"):
            if not _column_exists("transporte_multas", "status"):
                conn.execute(text("ALTER TABLE transporte_multas ADD COLUMN status VARCHAR NOT NULL DEFAULT 'a_pagar'"))
            if not _column_exists("transporte_multas", "amount"):
                conn.execute(text("ALTER TABLE transporte_multas ADD COLUMN amount INTEGER"))
            if not _column_exists("transporte_multas", "voluntary"):
                conn.execute(text("ALTER TABLE transporte_multas ADD COLUMN voluntary BOOLEAN"))
            if not _column_exists("transporte_multas", "acta"):
                conn.execute(text("ALTER TABLE transporte_multas ADD COLUMN acta VARCHAR"))
            if not _column_exists("transporte_multas", "infraccion"):
                conn.execute(text("ALTER TABLE transporte_multas ADD COLUMN infraccion VARCHAR"))
            if not _column_exists("transporte_multas", "lugar_infraccion"):
                conn.execute(text("ALTER TABLE transporte_multas ADD COLUMN lugar_infraccion VARCHAR"))
            if not _column_exists("transporte_multas", "municipal_section"):
                conn.execute(text("ALTER TABLE transporte_multas ADD COLUMN municipal_section VARCHAR"))
            if not _column_exists("transporte_multas", "issued_at"):
                conn.execute(text("ALTER TABLE transporte_multas ADD COLUMN issued_at DATETIME"))
            if not _column_exists("transporte_multas", "due_at"):
                conn.execute(text("ALTER TABLE transporte_multas ADD COLUMN due_at DATETIME"))
            if not _column_exists("transporte_multas", "consulted_at"):
                conn.execute(text("ALTER TABLE transporte_multas ADD COLUMN consulted_at DATETIME"))
            if not _column_exists("transporte_multas", "claim_reason"):
                conn.execute(text("ALTER TABLE transporte_multas ADD COLUMN claim_reason VARCHAR"))
            conn.execute(text(
                "UPDATE transporte_multas SET status = 'pagada' WHERE paid = 1 AND (status IS NULL OR status = '' OR status = 'a_pagar')"
            ))
            conn.execute(text(
                "UPDATE transporte_multas SET status = 'a_pagar' WHERE (paid = 0 OR paid IS NULL) AND (status IS NULL OR status = '')"
            ))
        conn.execute(text("""
            CREATE TABLE IF NOT EXISTS transporte_notas (
                id INTEGER NOT NULL PRIMARY KEY,
                transport_id INTEGER NOT NULL,
                description VARCHAR NOT NULL,
                observed_by VARCHAR,
                created_at DATETIME NOT NULL,
                FOREIGN KEY(transport_id) REFERENCES transportes (id)
            )
        """))
        conn.execute(text(
            "CREATE INDEX IF NOT EXISTS ix_transporte_notas_transport_id ON transporte_notas (transport_id)"
        ))
        conn.execute(text("""
            CREATE TABLE IF NOT EXISTS transporte_lugares_service (
                id INTEGER NOT NULL PRIMARY KEY,
                transport_id INTEGER NOT NULL,
                name VARCHAR NOT NULL,
                phone VARCHAR,
                address VARCHAR,
                website VARCHAR,
                FOREIGN KEY(transport_id) REFERENCES transportes (id)
            )
        """))
        conn.execute(text(
            "CREATE INDEX IF NOT EXISTS ix_transporte_lugares_service_transport_id "
            "ON transporte_lugares_service (transport_id)"
        ))
        conn.execute(text("""
            CREATE TABLE IF NOT EXISTS transporte_reparaciones (
                id INTEGER NOT NULL PRIMARY KEY,
                transport_id INTEGER NOT NULL,
                reason VARCHAR NOT NULL,
                place VARCHAR NOT NULL,
                taken_by VARCHAR NOT NULL,
                sent_at DATETIME NOT NULL,
                returned_at DATETIME,
                picked_up_by VARCHAR,
                cost INTEGER,
                fix_note VARCHAR,
                still_broken BOOLEAN NOT NULL DEFAULT 0,
                FOREIGN KEY(transport_id) REFERENCES transportes (id)
            )
        """))
        conn.execute(text(
            "CREATE INDEX IF NOT EXISTS ix_transporte_reparaciones_transport_id "
            "ON transporte_reparaciones (transport_id)"
        ))

    if _column_exists("transporte_usos", "id") and not _column_exists("transporte_usos", "with_transport_id"):
        with engine.begin() as conn:
            conn.execute(text("ALTER TABLE transporte_usos ADD COLUMN with_transport_id INTEGER"))
            conn.execute(text(
                "CREATE INDEX IF NOT EXISTS ix_transporte_usos_with_transport_id "
                "ON transporte_usos (with_transport_id)"
            ))

    if _column_exists("transporte_usos", "id") and not _column_exists("transporte_usos", "obra"):
        with engine.begin() as conn:
            conn.execute(text("ALTER TABLE transporte_usos ADD COLUMN obra VARCHAR"))

    if _column_exists("history_units", "id") and not _column_exists("history_units", "amount"):
        with engine.begin() as conn:
            conn.execute(text("ALTER TABLE history_units ADD COLUMN amount INTEGER"))

    if _column_exists("obras", "id") and not _column_exists("obras", "stage"):
        with engine.begin() as conn:
            conn.execute(text(
                "ALTER TABLE obras ADD COLUMN stage VARCHAR NOT NULL DEFAULT 'trabajando'"
            ))

    if not _column_exists("items", "track_units"):
        with engine.begin() as conn:
            conn.execute(text(
                "ALTER TABLE items ADD COLUMN track_units BOOLEAN NOT NULL DEFAULT 0"
            ))

    if _column_exists("items", "id") and not _column_exists("items", "inner_quantity"):
        with engine.begin() as conn:
            conn.execute(text(
                "ALTER TABLE items ADD COLUMN inner_quantity BOOLEAN NOT NULL DEFAULT 0"
            ))

    if _column_exists("items", "id") and not _column_exists("items", "code_prefix"):
        with engine.begin() as conn:
            conn.execute(text("ALTER TABLE items ADD COLUMN code_prefix VARCHAR"))

    if _column_exists("items", "id") and not _column_exists("items", "aliases"):
        with engine.begin() as conn:
            conn.execute(text("ALTER TABLE items ADD COLUMN aliases VARCHAR"))

    if _column_exists("item_units", "id") and not _column_exists("item_units", "image_filename"):
        with engine.begin() as conn:
            conn.execute(text("ALTER TABLE item_units ADD COLUMN image_filename VARCHAR"))

    if _column_exists("item_units", "id") and not _column_exists("item_units", "quantity"):
        with engine.begin() as conn:
            conn.execute(text(
                "ALTER TABLE item_units ADD COLUMN quantity INTEGER NOT NULL DEFAULT 1"
            ))

    if _column_exists("item_units", "id") and not _column_exists("item_units", "name"):
        with engine.begin() as conn:
            conn.execute(text("ALTER TABLE item_units ADD COLUMN name VARCHAR"))

    if _column_exists("item_units", "id") and not _column_exists("item_units", "is_broken"):
        with engine.begin() as conn:
            conn.execute(text(
                "ALTER TABLE item_units ADD COLUMN is_broken BOOLEAN NOT NULL DEFAULT 0"
            ))

    if _column_exists("item_units", "id") and not _column_exists("item_units", "damage_note"):
        with engine.begin() as conn:
            conn.execute(text("ALTER TABLE item_units ADD COLUMN damage_note VARCHAR"))

    if _column_exists("item_units", "id") and not _column_exists("item_units", "description"):
        with engine.begin() as conn:
            conn.execute(text("ALTER TABLE item_units ADD COLUMN description VARCHAR"))

    if _column_exists("item_units", "id") and not _column_exists("item_units", "labeled"):
        with engine.begin() as conn:
            conn.execute(text(
                "ALTER TABLE item_units ADD COLUMN labeled BOOLEAN NOT NULL DEFAULT 0"
            ))

    if _column_exists("item_units", "id") and not _column_exists("item_units", "repair_note"):
        with engine.begin() as conn:
            conn.execute(text("ALTER TABLE item_units ADD COLUMN repair_note VARCHAR"))

    if _column_exists("observations", "id") and not _column_exists("observations", "unit_id"):
        with engine.begin() as conn:
            conn.execute(text(
                "ALTER TABLE observations ADD COLUMN unit_id INTEGER REFERENCES item_units(id)"
            ))

    if _column_exists("observations", "unit_id"):
        with engine.begin() as conn:
            conn.execute(text(
                "CREATE INDEX IF NOT EXISTS ix_observations_unit_id ON observations (unit_id)"
            ))

    if _column_exists("categories", "id") and not _column_exists("categories", "seed_key"):
        with engine.begin() as conn:
            conn.execute(text("ALTER TABLE categories ADD COLUMN seed_key VARCHAR"))

    if _column_exists("categories", "id") and not _column_exists("categories", "unit"):
        with engine.begin() as conn:
            conn.execute(text(
                "ALTER TABLE categories ADD COLUMN unit VARCHAR NOT NULL DEFAULT 'unidad'"
            ))

    if _column_exists("categories", "id") and not _column_exists("categories", "hint"):
        with engine.begin() as conn:
            conn.execute(text("ALTER TABLE categories ADD COLUMN hint VARCHAR"))

    if _column_exists("categories", "id") and not _column_exists("categories", "is_repairable"):
        with engine.begin() as conn:
            conn.execute(text(
                "ALTER TABLE categories ADD COLUMN is_repairable BOOLEAN NOT NULL DEFAULT 0"
            ))
            conn.execute(text("""
                UPDATE categories SET is_repairable = 1
                WHERE lower(name) IN (
                    'maquinas y herramientas eléctricas de mano',
                    'maquinas y herramientas electricas de mano',
                    'maquinas y herramientas eléctricas de obra',
                    'maquinas y herramientas electricas de obra'
                )
                OR seed_key IN (
                    'maquinas y herramientas electricas de mano',
                    'maquinas y herramientas electricas de obra'
                )
            """))

    with engine.begin() as conn:
        conn.execute(text("""
            CREATE TABLE IF NOT EXISTS viajes (
                id INTEGER NOT NULL PRIMARY KEY,
                direction VARCHAR NOT NULL,
                person VARCHAR NOT NULL,
                place VARCHAR NOT NULL,
                occurred_at DATETIME NOT NULL,
                user_id INTEGER,
                note VARCHAR,
                FOREIGN KEY(user_id) REFERENCES users (id)
            )
        """))
        conn.execute(text("CREATE INDEX IF NOT EXISTS ix_viajes_id ON viajes (id)"))
        conn.execute(text("CREATE INDEX IF NOT EXISTS ix_viajes_direction ON viajes (direction)"))
        conn.execute(text("CREATE INDEX IF NOT EXISTS ix_viajes_place ON viajes (place)"))
        conn.execute(text("CREATE INDEX IF NOT EXISTS ix_viajes_occurred_at ON viajes (occurred_at)"))

    if _column_exists("historal", "id") and not _column_exists("historal", "viaje_id"):
        with engine.begin() as conn:
            conn.execute(text(
                "ALTER TABLE historal ADD COLUMN viaje_id INTEGER REFERENCES viajes(id)"
            ))
            conn.execute(text(
                "CREATE INDEX IF NOT EXISTS ix_historal_viaje_id ON historal (viaje_id)"
            ))

    if _column_exists("item_units", "id"):
        with engine.begin() as conn:
            conn.execute(text("""
                CREATE TABLE IF NOT EXISTS unit_photos (
                    id INTEGER NOT NULL PRIMARY KEY,
                    unit_id INTEGER NOT NULL,
                    filename VARCHAR NOT NULL,
                    position INTEGER NOT NULL DEFAULT 0,
                    created_at DATETIME,
                    FOREIGN KEY(unit_id) REFERENCES item_units (id)
                )
            """))
            conn.execute(text(
                "CREATE INDEX IF NOT EXISTS ix_unit_photos_unit_id ON unit_photos (unit_id)"
            ))
            conn.execute(text("""
                INSERT INTO unit_photos (unit_id, filename, position, created_at)
                SELECT u.id, u.image_filename, 0, CURRENT_TIMESTAMP
                FROM item_units u
                WHERE u.image_filename IS NOT NULL AND u.image_filename != ''
                  AND NOT EXISTS (
                    SELECT 1 FROM unit_photos p WHERE p.unit_id = u.id
                  )
            """))

    with engine.begin() as conn:
        conn.execute(text("""
            CREATE TABLE IF NOT EXISTS email_reports (
                id INTEGER NOT NULL PRIMARY KEY,
                name VARCHAR NOT NULL,
                enabled BOOLEAN NOT NULL DEFAULT 1,
                frequency VARCHAR NOT NULL DEFAULT 'monthly',
                combine BOOLEAN NOT NULL DEFAULT 1,
                item_ids VARCHAR,
                kind VARCHAR NOT NULL DEFAULT 'pending',
                last_sent DATETIME
            )
        """))
        conn.execute(text("CREATE INDEX IF NOT EXISTS ix_email_reports_id ON email_reports (id)"))

    if _column_exists("email_reports", "id") and not _column_exists("email_reports", "kind"):
        with engine.begin() as conn:
            conn.execute(text(
                "ALTER TABLE email_reports ADD COLUMN kind VARCHAR NOT NULL DEFAULT 'pending'"
            ))

    with engine.begin() as conn:
        conn.execute(text("""
            CREATE TABLE IF NOT EXISTS prepared_trips (
                id INTEGER NOT NULL PRIMARY KEY,
                place VARCHAR NOT NULL,
                name VARCHAR,
                prepared_by VARCHAR NOT NULL,
                pickup_person VARCHAR,
                note VARCHAR,
                status VARCHAR NOT NULL DEFAULT 'ready',
                created_at DATETIME NOT NULL,
                taken_at DATETIME,
                cancelled_at DATETIME,
                user_id INTEGER,
                viaje_id INTEGER,
                FOREIGN KEY(user_id) REFERENCES users (id),
                FOREIGN KEY(viaje_id) REFERENCES viajes (id)
            )
        """))
        conn.execute(text("CREATE INDEX IF NOT EXISTS ix_prepared_trips_status ON prepared_trips (status)"))
        conn.execute(text("CREATE INDEX IF NOT EXISTS ix_prepared_trips_place ON prepared_trips (place)"))
        conn.execute(text("""
            CREATE TABLE IF NOT EXISTS prepared_trip_lines (
                id INTEGER NOT NULL PRIMARY KEY,
                trip_id INTEGER NOT NULL,
                item_id INTEGER NOT NULL,
                quantity INTEGER NOT NULL DEFAULT 1,
                unit_id INTEGER,
                code VARCHAR,
                label VARCHAR,
                FOREIGN KEY(trip_id) REFERENCES prepared_trips (id),
                FOREIGN KEY(item_id) REFERENCES items (id),
                FOREIGN KEY(unit_id) REFERENCES item_units (id)
            )
        """))
        conn.execute(text(
            "CREATE INDEX IF NOT EXISTS ix_prepared_trip_lines_trip_id ON prepared_trip_lines (trip_id)"
        ))
        conn.execute(text(
            "CREATE INDEX IF NOT EXISTS ix_prepared_trip_lines_item_id ON prepared_trip_lines (item_id)"
        ))

    if _column_exists("prepared_trips", "id") and not _column_exists("prepared_trips", "name"):
        with engine.begin() as conn:
            conn.execute(text("ALTER TABLE prepared_trips ADD COLUMN name VARCHAR"))

    if _column_exists("item_units", "id") and not _column_exists("item_units", "modelo"):
        with engine.begin() as conn:
            conn.execute(text("ALTER TABLE item_units ADD COLUMN modelo VARCHAR"))
    if _column_exists("item_units", "id") and not _column_exists("item_units", "marca"):
        with engine.begin() as conn:
            conn.execute(text("ALTER TABLE item_units ADD COLUMN marca VARCHAR"))
    if _column_exists("item_units", "id") and not _column_exists("item_units", "codigo_fabricante"):
        with engine.begin() as conn:
            conn.execute(text("ALTER TABLE item_units ADD COLUMN codigo_fabricante VARCHAR"))
    if _column_exists("item_units", "id") and not _column_exists("item_units", "datos_extra"):
        with engine.begin() as conn:
            conn.execute(text("ALTER TABLE item_units ADD COLUMN datos_extra VARCHAR"))

    with engine.begin() as conn:
        conn.execute(text("""
            CREATE TABLE IF NOT EXISTS repuestos (
                id INTEGER NOT NULL PRIMARY KEY,
                name VARCHAR NOT NULL,
                part_number VARCHAR,
                quantity INTEGER NOT NULL DEFAULT 1,
                source_unit_id INTEGER,
                source_code VARCHAR,
                source_model VARCHAR,
                reason VARCHAR,
                observation VARCHAR,
                place VARCHAR,
                status VARCHAR NOT NULL DEFAULT 'disponible',
                created_at DATETIME,
                FOREIGN KEY(source_unit_id) REFERENCES item_units (id)
            )
        """))
        conn.execute(text("CREATE INDEX IF NOT EXISTS ix_repuestos_part_number ON repuestos (part_number)"))
        conn.execute(text("CREATE INDEX IF NOT EXISTS ix_repuestos_source_unit_id ON repuestos (source_unit_id)"))
        conn.execute(text("CREATE INDEX IF NOT EXISTS ix_repuestos_status ON repuestos (status)"))
        conn.execute(text("""
            CREATE TABLE IF NOT EXISTS repuesto_modelos (
                id INTEGER NOT NULL PRIMARY KEY,
                repuesto_id INTEGER NOT NULL,
                model_name VARCHAR NOT NULL,
                model_key VARCHAR NOT NULL,
                FOREIGN KEY(repuesto_id) REFERENCES repuestos (id)
            )
        """))
        conn.execute(text(
            "CREATE INDEX IF NOT EXISTS ix_repuesto_modelos_repuesto_id ON repuesto_modelos (repuesto_id)"
        ))
        conn.execute(text(
            "CREATE INDEX IF NOT EXISTS ix_repuesto_modelos_model_key ON repuesto_modelos (model_key)"
        ))
        conn.execute(text("""
            CREATE TABLE IF NOT EXISTS pieza_necesidades (
                id INTEGER NOT NULL PRIMARY KEY,
                unit_id INTEGER NOT NULL,
                name VARCHAR NOT NULL,
                part_number VARCHAR,
                FOREIGN KEY(unit_id) REFERENCES item_units (id)
            )
        """))
        conn.execute(text(
            "CREATE INDEX IF NOT EXISTS ix_pieza_necesidades_unit_id ON pieza_necesidades (unit_id)"
        ))

    if _column_exists("repuestos", "id") and not _column_exists("repuestos", "observation"):
        with engine.begin() as conn:
            conn.execute(text("ALTER TABLE repuestos ADD COLUMN observation VARCHAR"))
    if _column_exists("repuestos", "id") and not _column_exists("repuestos", "place"):
        with engine.begin() as conn:
            conn.execute(text("ALTER TABLE repuestos ADD COLUMN place VARCHAR"))
    if _column_exists("repuestos", "id") and not _column_exists("repuestos", "marca"):
        with engine.begin() as conn:
            conn.execute(text("ALTER TABLE repuestos ADD COLUMN marca VARCHAR"))

    with engine.begin() as conn:
        conn.execute(text("""
            CREATE TABLE IF NOT EXISTS marcas (
                id INTEGER NOT NULL PRIMARY KEY,
                name VARCHAR NOT NULL,
                name_key VARCHAR NOT NULL
            )
        """))
        conn.execute(text("CREATE UNIQUE INDEX IF NOT EXISTS uq_marcas_name_key ON marcas (name_key)"))
        conn.execute(text("""
            CREATE TABLE IF NOT EXISTS modelos_tecnicos (
                id INTEGER NOT NULL PRIMARY KEY,
                marca_id INTEGER NOT NULL,
                name VARCHAR NOT NULL,
                name_key VARCHAR NOT NULL,
                numero_comercial VARCHAR,
                variante VARCHAR,
                tipo VARCHAR,
                tension VARCHAR,
                potencia VARCHAR,
                anio INTEGER,
                anio_aproximado BOOLEAN NOT NULL DEFAULT 0,
                despiece_filename VARCHAR,
                created_at DATETIME,
                FOREIGN KEY(marca_id) REFERENCES marcas (id)
            )
        """))
        conn.execute(text(
            "CREATE INDEX IF NOT EXISTS ix_modelos_tecnicos_marca_id ON modelos_tecnicos (marca_id)"
        ))
        conn.execute(text(
            "CREATE UNIQUE INDEX IF NOT EXISTS uq_modelo_marca_nombre ON modelos_tecnicos (marca_id, name_key)"
        ))
        conn.execute(text("""
            CREATE TABLE IF NOT EXISTS modelo_componentes (
                id INTEGER NOT NULL PRIMARY KEY,
                modelo_id INTEGER NOT NULL,
                name VARCHAR NOT NULL,
                funcion VARCHAR NOT NULL,
                codigo_original VARCHAR,
                medidas VARCHAR,
                fallas VARCHAR,
                sort_order INTEGER NOT NULL DEFAULT 0,
                FOREIGN KEY(modelo_id) REFERENCES modelos_tecnicos (id)
            )
        """))
        conn.execute(text(
            "CREATE INDEX IF NOT EXISTS ix_modelo_componentes_modelo_id ON modelo_componentes (modelo_id)"
        ))
        conn.execute(text("""
            CREATE TABLE IF NOT EXISTS eventos_tecnicos (
                id INTEGER NOT NULL PRIMARY KEY,
                unit_id INTEGER NOT NULL,
                falla VARCHAR,
                sintomas VARCHAR,
                sospecha VARCHAR,
                diagnostico VARCHAR,
                reparacion VARCHAR,
                repuestos_texto VARCHAR,
                repuestos_comprados VARCHAR,
                costo_repuestos INTEGER,
                mano_obra INTEGER,
                otros_costos INTEGER,
                tecnico VARCHAR,
                fecha_ingreso VARCHAR,
                fecha_fin VARCHAR,
                estado_tecnico VARCHAR,
                user_id INTEGER,
                user_name VARCHAR,
                created_at DATETIME,
                FOREIGN KEY(unit_id) REFERENCES item_units (id)
            )
        """))
        conn.execute(text(
            "CREATE INDEX IF NOT EXISTS ix_eventos_tecnicos_unit_id ON eventos_tecnicos (unit_id)"
        ))
        conn.execute(text("""
            CREATE TABLE IF NOT EXISTS evento_fotos (
                id INTEGER NOT NULL PRIMARY KEY,
                evento_id INTEGER NOT NULL,
                filename VARCHAR NOT NULL,
                created_at DATETIME,
                FOREIGN KEY(evento_id) REFERENCES eventos_tecnicos (id)
            )
        """))
        conn.execute(text(
            "CREATE INDEX IF NOT EXISTS ix_evento_fotos_evento_id ON evento_fotos (evento_id)"
        ))
        conn.execute(text("""
            CREATE TABLE IF NOT EXISTS evento_repuestos (
                id INTEGER NOT NULL PRIMARY KEY,
                evento_id INTEGER NOT NULL,
                repuesto_id INTEGER,
                item_id INTEGER,
                unit_id INTEGER,
                name VARCHAR NOT NULL,
                quantity INTEGER NOT NULL DEFAULT 1,
                costo INTEGER,
                solicitud_id INTEGER,
                FOREIGN KEY(evento_id) REFERENCES eventos_tecnicos (id)
            )
        """))
        conn.execute(text(
            "CREATE INDEX IF NOT EXISTS ix_evento_repuestos_evento_id ON evento_repuestos (evento_id)"
        ))
        conn.execute(text("""
            CREATE TABLE IF NOT EXISTS cotizaciones (
                id INTEGER NOT NULL PRIMARY KEY,
                unit_id INTEGER,
                modelo_tecnico_id INTEGER,
                repuesto_id INTEGER,
                tipo VARCHAR NOT NULL,
                descripcion VARCHAR NOT NULL,
                marca VARCHAR,
                modelo VARCHAR,
                proveedor VARCHAR,
                url VARCHAR,
                fecha VARCHAR,
                precio INTEGER NOT NULL,
                user_id INTEGER,
                created_at DATETIME
            )
        """))
        conn.execute(text("CREATE INDEX IF NOT EXISTS ix_cotizaciones_unit_id ON cotizaciones (unit_id)"))
        conn.execute(text("CREATE INDEX IF NOT EXISTS ix_cotizaciones_tipo ON cotizaciones (tipo)"))
        conn.execute(text("""
            CREATE TABLE IF NOT EXISTS reglas_evaluacion (
                id INTEGER NOT NULL PRIMARY KEY,
                corte_reparar INTEGER NOT NULL DEFAULT 33,
                corte_reemplazar INTEGER NOT NULL DEFAULT 50
            )
        """))
        conn.execute(text("""
            CREATE TABLE IF NOT EXISTS solicitudes_compra (
                id INTEGER NOT NULL PRIMARY KEY,
                unit_id INTEGER NOT NULL,
                evento_id INTEGER,
                name VARCHAR NOT NULL,
                part_number VARCHAR,
                quantity INTEGER NOT NULL DEFAULT 1,
                note VARCHAR,
                user_id INTEGER,
                user_name VARCHAR,
                status VARCHAR NOT NULL DEFAULT 'pendiente',
                created_at DATETIME,
                FOREIGN KEY(unit_id) REFERENCES item_units (id)
            )
        """))
        conn.execute(text(
            "CREATE INDEX IF NOT EXISTS ix_solicitudes_compra_unit_id ON solicitudes_compra (unit_id)"
        ))
        conn.execute(text("""
            CREATE TABLE IF NOT EXISTS evaluacion_decisiones (
                id INTEGER NOT NULL PRIMARY KEY,
                unit_id INTEGER NOT NULL,
                decision VARCHAR NOT NULL,
                note VARCHAR,
                user_id INTEGER,
                user_name VARCHAR,
                created_at DATETIME,
                FOREIGN KEY(unit_id) REFERENCES item_units (id)
            )
        """))
        conn.execute(text(
            "CREATE INDEX IF NOT EXISTS ix_evaluacion_decisiones_unit_id ON evaluacion_decisiones (unit_id)"
        ))
        conn.execute(text("""
            CREATE TABLE IF NOT EXISTS catalogo_auditoria (
                id INTEGER NOT NULL PRIMARY KEY,
                entity VARCHAR NOT NULL,
                entity_id INTEGER,
                action VARCHAR NOT NULL,
                summary VARCHAR,
                user_id INTEGER,
                user_name VARCHAR,
                created_at DATETIME
            )
        """))
        conn.execute(text(
            "CREATE INDEX IF NOT EXISTS ix_catalogo_auditoria_entity ON catalogo_auditoria (entity)"
        ))
        conn.execute(text("""
            CREATE TABLE IF NOT EXISTS consultas_publicas (
                id INTEGER NOT NULL PRIMARY KEY,
                modelo_tecnico_id INTEGER NOT NULL,
                kind VARCHAR NOT NULL,
                query VARCHAR NOT NULL,
                payload VARCHAR,
                error VARCHAR,
                consulted_at DATETIME
            )
        """))
        conn.execute(text(
            "CREATE INDEX IF NOT EXISTS ix_consultas_publicas_modelo ON consultas_publicas (modelo_tecnico_id, kind)"
        ))

    with engine.begin() as conn:
        conn.execute(text("""
            CREATE TABLE IF NOT EXISTS catalogo_marcas (
                id INTEGER NOT NULL PRIMARY KEY,
                name VARCHAR NOT NULL,
                name_key VARCHAR NOT NULL,
                created_at DATETIME
            )
        """))
        conn.execute(text(
            "CREATE UNIQUE INDEX IF NOT EXISTS uq_catalogo_marcas_name_key ON catalogo_marcas (name_key)"
        ))
        conn.execute(text("""
            CREATE TABLE IF NOT EXISTS catalogo_tipos (
                id INTEGER NOT NULL PRIMARY KEY,
                name VARCHAR NOT NULL,
                name_key VARCHAR NOT NULL,
                sort_order INTEGER NOT NULL DEFAULT 0
            )
        """))
        conn.execute(text(
            "CREATE UNIQUE INDEX IF NOT EXISTS uq_catalogo_tipos_name_key ON catalogo_tipos (name_key)"
        ))
        conn.execute(text("""
            CREATE TABLE IF NOT EXISTS catalogo_modelos (
                id INTEGER NOT NULL PRIMARY KEY,
                marca_id INTEGER NOT NULL,
                tipo_id INTEGER NOT NULL,
                name VARCHAR NOT NULL,
                name_key VARCHAR NOT NULL,
                created_at DATETIME,
                FOREIGN KEY(marca_id) REFERENCES catalogo_marcas (id),
                FOREIGN KEY(tipo_id) REFERENCES catalogo_tipos (id)
            )
        """))
        conn.execute(text(
            "CREATE UNIQUE INDEX IF NOT EXISTS uq_catalogo_modelo_marca ON catalogo_modelos (marca_id, name_key)"
        ))
        conn.execute(text("""
            CREATE TABLE IF NOT EXISTS catalogo_variantes (
                id INTEGER NOT NULL PRIMARY KEY,
                modelo_id INTEGER NOT NULL,
                codigo_fabricante VARCHAR,
                codigo_key VARCHAR,
                denominacion VARCHAR,
                tension VARCHAR,
                frecuencia VARCHAR,
                potencia VARCHAR,
                velocidad VARCHAR,
                anio_desde INTEGER,
                anio_hasta INTEGER,
                anio_aproximado BOOLEAN NOT NULL DEFAULT 0,
                observaciones VARCHAR,
                created_at DATETIME,
                FOREIGN KEY(modelo_id) REFERENCES catalogo_modelos (id)
            )
        """))
        conn.execute(text(
            "CREATE UNIQUE INDEX IF NOT EXISTS uq_catalogo_variante_codigo ON catalogo_variantes (codigo_key)"
        ))
        conn.execute(text("""
            CREATE TABLE IF NOT EXISTS catalogo_fuentes (
                id INTEGER NOT NULL PRIMARY KEY,
                titulo VARCHAR NOT NULL,
                url VARCHAR,
                clase VARCHAR NOT NULL,
                nota VARCHAR,
                consultado_en VARCHAR,
                created_at DATETIME
            )
        """))
        conn.execute(text("""
            CREATE TABLE IF NOT EXISTS catalogo_componentes (
                id INTEGER NOT NULL PRIMARY KEY,
                name VARCHAR NOT NULL,
                name_key VARCHAR NOT NULL,
                funcion VARCHAR NOT NULL,
                descripcion VARCHAR,
                tipo_pieza VARCHAR NOT NULL,
                codigo_original VARCHAR,
                codigo_key VARCHAR,
                material VARCHAR,
                especificacion_electrica VARCHAR,
                fallas VARCHAR,
                fuente_id INTEGER,
                created_at DATETIME,
                FOREIGN KEY(fuente_id) REFERENCES catalogo_fuentes (id)
            )
        """))
        conn.execute(text(
            "CREATE INDEX IF NOT EXISTS ix_catalogo_componentes_codigo ON catalogo_componentes (codigo_key)"
        ))
        conn.execute(text("""
            CREATE TABLE IF NOT EXISTS catalogo_codigos (
                id INTEGER NOT NULL PRIMARY KEY,
                componente_id INTEGER NOT NULL,
                codigo VARCHAR NOT NULL,
                codigo_key VARCHAR NOT NULL,
                kind VARCHAR NOT NULL,
                FOREIGN KEY(componente_id) REFERENCES catalogo_componentes (id)
            )
        """))
        conn.execute(text(
            "CREATE INDEX IF NOT EXISTS ix_catalogo_codigos_key ON catalogo_codigos (codigo_key)"
        ))
        conn.execute(text("""
            CREATE TABLE IF NOT EXISTS catalogo_aplicaciones (
                id INTEGER NOT NULL PRIMARY KEY,
                componente_id INTEGER NOT NULL,
                variante_id INTEGER NOT NULL,
                posicion VARCHAR,
                cantidad INTEGER NOT NULL DEFAULT 1,
                FOREIGN KEY(componente_id) REFERENCES catalogo_componentes (id),
                FOREIGN KEY(variante_id) REFERENCES catalogo_variantes (id)
            )
        """))
        conn.execute(text(
            "CREATE INDEX IF NOT EXISTS ix_catalogo_aplicaciones_variante ON catalogo_aplicaciones (variante_id)"
        ))
        conn.execute(text("""
            CREATE TABLE IF NOT EXISTS catalogo_atributos (
                id INTEGER NOT NULL PRIMARY KEY,
                tipo_pieza VARCHAR NOT NULL,
                name VARCHAR NOT NULL,
                name_key VARCHAR NOT NULL,
                unidad VARCHAR,
                sort_order INTEGER NOT NULL DEFAULT 0
            )
        """))
        conn.execute(text(
            "CREATE UNIQUE INDEX IF NOT EXISTS uq_catalogo_atributo_tipo ON catalogo_atributos (tipo_pieza, name_key)"
        ))
        conn.execute(text("""
            CREATE TABLE IF NOT EXISTS catalogo_mediciones (
                id INTEGER NOT NULL PRIMARY KEY,
                componente_id INTEGER NOT NULL,
                atributo VARCHAR NOT NULL,
                valor VARCHAR NOT NULL,
                unidad VARCHAR,
                fuente_id INTEGER,
                FOREIGN KEY(componente_id) REFERENCES catalogo_componentes (id),
                FOREIGN KEY(fuente_id) REFERENCES catalogo_fuentes (id)
            )
        """))
        conn.execute(text("""
            CREATE TABLE IF NOT EXISTS catalogo_compatibilidades (
                id INTEGER NOT NULL PRIMARY KEY,
                origen_id INTEGER NOT NULL,
                equivalente_id INTEGER NOT NULL,
                estado VARCHAR NOT NULL,
                evidencia VARCHAR,
                fuente_id INTEGER,
                nota VARCHAR,
                user_id INTEGER,
                user_name VARCHAR,
                verificado_en VARCHAR,
                created_at DATETIME,
                FOREIGN KEY(origen_id) REFERENCES catalogo_componentes (id),
                FOREIGN KEY(equivalente_id) REFERENCES catalogo_componentes (id),
                FOREIGN KEY(fuente_id) REFERENCES catalogo_fuentes (id)
            )
        """))
        conn.execute(text("""
            CREATE TABLE IF NOT EXISTS catalogo_validaciones (
                id INTEGER NOT NULL PRIMARY KEY,
                compatibilidad_id INTEGER NOT NULL,
                estado VARCHAR NOT NULL,
                evidencia VARCHAR,
                nota VARCHAR,
                user_id INTEGER,
                user_name VARCHAR,
                created_at DATETIME,
                FOREIGN KEY(compatibilidad_id) REFERENCES catalogo_compatibilidades (id)
            )
        """))
        conn.execute(text("""
            CREATE TABLE IF NOT EXISTS catalogo_documentos (
                id INTEGER NOT NULL PRIMARY KEY,
                variante_id INTEGER,
                componente_id INTEGER,
                kind VARCHAR NOT NULL,
                titulo VARCHAR NOT NULL,
                url VARCHAR,
                fuente_id INTEGER,
                created_at DATETIME,
                FOREIGN KEY(variante_id) REFERENCES catalogo_variantes (id),
                FOREIGN KEY(componente_id) REFERENCES catalogo_componentes (id),
                FOREIGN KEY(fuente_id) REFERENCES catalogo_fuentes (id)
            )
        """))
        conn.execute(text("""
            CREATE TABLE IF NOT EXISTS catalogo_zonas (
                id INTEGER NOT NULL PRIMARY KEY,
                documento_id INTEGER NOT NULL,
                componente_id INTEGER,
                posicion VARCHAR,
                x REAL NOT NULL,
                y REAL NOT NULL,
                w REAL NOT NULL,
                h REAL NOT NULL,
                FOREIGN KEY(documento_id) REFERENCES catalogo_documentos (id),
                FOREIGN KEY(componente_id) REFERENCES catalogo_componentes (id)
            )
        """))
        conn.execute(text("""
            CREATE TABLE IF NOT EXISTS catalogo_cotizaciones (
                id INTEGER NOT NULL PRIMARY KEY,
                componente_id INTEGER,
                variante_id INTEGER,
                precio INTEGER NOT NULL,
                moneda VARCHAR NOT NULL,
                proveedor VARCHAR NOT NULL,
                url VARCHAR,
                fecha VARCHAR,
                disponibilidad VARCHAR,
                variante_texto VARCHAR,
                fuente_id INTEGER,
                created_at DATETIME,
                FOREIGN KEY(componente_id) REFERENCES catalogo_componentes (id),
                FOREIGN KEY(variante_id) REFERENCES catalogo_variantes (id),
                FOREIGN KEY(fuente_id) REFERENCES catalogo_fuentes (id)
            )
        """))

    for column, ddl in (
        ("modelo_tecnico_id", "ALTER TABLE item_units ADD COLUMN modelo_tecnico_id INTEGER"),
        ("numero_serie", "ALTER TABLE item_units ADD COLUMN numero_serie VARCHAR"),
        ("fecha_adquisicion", "ALTER TABLE item_units ADD COLUMN fecha_adquisicion VARCHAR"),
        ("observaciones_tecnicas", "ALTER TABLE item_units ADD COLUMN observaciones_tecnicas VARCHAR"),
        ("estado_tecnico", "ALTER TABLE item_units ADD COLUMN estado_tecnico VARCHAR"),
        ("identity_status", "ALTER TABLE item_units ADD COLUMN identity_status VARCHAR"),
    ):
        if _column_exists("item_units", "id") and not _column_exists("item_units", column):
            with engine.begin() as conn:
                conn.execute(text(ddl))


def ensure_phone_unique_index():
    if not SQLALCHEMY_DATABASE_URL.startswith("sqlite"):
        return
    if not _column_exists("users", "phone"):
        return
    try:
        with engine.begin() as conn:
            conn.execute(text(
                "CREATE UNIQUE INDEX IF NOT EXISTS ix_users_phone ON users (phone)"
            ))
    except Exception:
        pass


def ensure_telegram_unique_index():
    if not SQLALCHEMY_DATABASE_URL.startswith("sqlite"):
        return
    try:
        with engine.begin() as conn:
            if _column_exists("users", "telegram_id"):
                conn.execute(text(
                    "CREATE UNIQUE INDEX IF NOT EXISTS ix_users_telegram_id ON users (telegram_id)"
                ))
            if _column_exists("users", "telegram_link_token"):
                conn.execute(text(
                    "CREATE UNIQUE INDEX IF NOT EXISTS ix_users_telegram_link_token "
                    "ON users (telegram_link_token)"
                ))
    except Exception:
        pass
