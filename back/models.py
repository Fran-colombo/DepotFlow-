from datetime import datetime
from sqlalchemy import Boolean, Column, Float, Integer, String, DateTime, Enum, ForeignKey, UniqueConstraint
from database import Base
import enum
from sqlalchemy.orm import relationship


class ActionEnum(enum.Enum):
    retiro = "retiro"
    devolucion = "devolucion"
    carga = "carga"
    traslado = "traslado"
    descarte = "descarte"
    no_volvio = "no_volvio"
    uso_galpon = "uso_galpon"
    transformacion = "transformacion"

class RoleEnum(enum.Enum):
     admin = "admin"
     user = "user"
     sysadmin = "sysadmin"

class Item(Base):
    __tablename__ = "items"

    id = Column(Integer, primary_key=True, index=True)
    name = Column(String, index=True)
    category = Column(String, index=True)
    description = Column(String, index=True)
    aliases = Column(String, nullable=True)
    totalAmount = Column(Integer, index=True)
    actualAmount = Column(Integer, nullable=False)
    is_available = Column(Boolean, default=True)
    shed_id = Column(Integer, ForeignKey("sheds.id"))
    shed = relationship("Shed", back_populates="items")
    zone_id = Column(Integer, ForeignKey("zones.id"), nullable=True)
    zone = relationship("Zone", back_populates="items")
    status = Column(Integer, default=1)
    image_filename = Column(String, nullable=True)
    track_units = Column(Boolean, default=False, nullable=False)
    inner_quantity = Column(Boolean, default=False, nullable=False)
    code_prefix = Column(String, nullable=True)

    observations = relationship("Observation", back_populates="item")
    movements = relationship("Movement", back_populates="item")

class Observation(Base):
    __tablename__ = "observations"
    
    id = Column(Integer, primary_key=True, index=True)
    item_id = Column(Integer, ForeignKey("items.id"))
    description = Column(String, nullable=False)
    date = Column(DateTime, nullable=False, default=datetime.utcnow)
    user_id = Column(Integer, ForeignKey("users.id"))
    user_name = Column(String, index=True)
    observed_by = Column(String, nullable=True)
    unit_id = Column(Integer, ForeignKey("item_units.id"), nullable=True, index=True)
    
    item = relationship("Item", back_populates="observations")
    user = relationship("User")

class User(Base):
        __tablename__ = "users"

        id = Column(Integer, primary_key=True, index=True)
        name = Column(String, index=True)
        surname = Column(String, index=True)
        email = Column(String, unique=True, index=True)
        password = Column(String)
        role = Column(Enum(RoleEnum), index=True)
        status = Column(Integer, default=1)
        phone = Column(String, unique=True, index=True, nullable=True)
        telegram_id = Column(String, unique=True, index=True, nullable=True)
        telegram_link_token = Column(String, unique=True, index=True, nullable=True)
        telegram_link_expires = Column(DateTime, nullable=True)

class Viaje(Base):
    __tablename__ = "viajes"

    id = Column(Integer, primary_key=True, index=True)
    direction = Column(String, nullable=False, index=True)
    person = Column(String, nullable=False)
    place = Column(String, nullable=False, index=True)
    occurred_at = Column(DateTime, nullable=False, index=True)
    user_id = Column(Integer, ForeignKey("users.id"), nullable=True)
    note = Column(String, nullable=True)


class History(Base):
    __tablename__ = "historal"

    id = Column(Integer, primary_key=True, index=True)
    itemId = Column(Integer, ForeignKey("items.id"))
    userId = Column(Integer, ForeignKey("users.id"))
    userName = Column(String, index=True)
    personWhoTook = Column(String, nullable=True)  
    action = Column(Enum(ActionEnum), index=True)
    amountRetired = Column(Integer, nullable=True)
    amountNotReturned = Column(Integer, index=True)
    date = Column(DateTime, nullable=False)
    place = Column(String, index=True)
    note = Column(String, nullable=True)
    turnback = Column(Boolean, default=False)
    turnbackDate = Column(DateTime, nullable=True)
    lastNotification = Column(DateTime, nullable=True)
    hideFromHistorial = Column(Boolean, default=False)
    viaje_id = Column(Integer, ForeignKey("viajes.id"), nullable=True, index=True)
    item = relationship("Item") 

class Movement(Base):
    __tablename__ = "movements"
    
    id = Column(Integer, primary_key=True, index=True)
    item_id = Column(Integer, ForeignKey("items.id"))
    item_name = Column(String)
    from_shed_id = Column(Integer, ForeignKey("sheds.id"))
    to_shed_id = Column(Integer, ForeignKey("sheds.id"))
    from_zone_id = Column(Integer, ForeignKey("zones.id"), nullable=True)
    to_zone_id = Column(Integer, ForeignKey("zones.id"), nullable=True)
    quantity = Column(Integer)
    username = Column(String)
    date = Column(DateTime, default=datetime.utcnow)
    user_id = Column(Integer, ForeignKey("users.id"))  
    
    item = relationship("Item", back_populates="movements")
    user = relationship("User")
    from_shed = relationship("Shed", foreign_keys=[from_shed_id])
    to_shed = relationship("Shed", foreign_keys=[to_shed_id])
    from_zone = relationship("Zone", foreign_keys=[from_zone_id])
    to_zone = relationship("Zone", foreign_keys=[to_zone_id])


class Shed(Base):
    __tablename__ = "sheds"
    id = Column(Integer, primary_key=True, index=True)
    name = Column(String, unique=True, nullable=False)
    items = relationship("Item", back_populates="shed")
    zones = relationship("Zone", back_populates="shed")


class Zone(Base):
    __tablename__ = "zones"
    __table_args__ = (UniqueConstraint("shed_id", "name", name="uq_zone_shed_name"),)

    id = Column(Integer, primary_key=True, index=True)
    name = Column(String, nullable=False, index=True)
    shed_id = Column(Integer, ForeignKey("sheds.id"), nullable=False)

    shed = relationship("Shed", back_populates="zones")
    items = relationship("Item", back_populates="zone")


class WhatsAppPendingAction(Base):
    __tablename__ = "whatsapp_pending_actions"

    id = Column(Integer, primary_key=True, index=True)
    phone = Column(String, unique=True, index=True, nullable=False)
    payload = Column(String, nullable=False)
    created_at = Column(DateTime, nullable=False, default=datetime.utcnow)


class Obra(Base):
    __tablename__ = "obras"

    id = Column(Integer, primary_key=True, index=True)
    name = Column(String, unique=True, nullable=False, index=True)
    active = Column(Boolean, default=True, nullable=False)
    stage = Column(String, nullable=False, default="trabajando")


class Empleado(Base):
    __tablename__ = "empleados"

    id = Column(Integer, primary_key=True, index=True)
    name = Column(String, unique=True, nullable=False, index=True)
    active = Column(Boolean, default=True, nullable=False)


class Category(Base):
    __tablename__ = "categories"

    id = Column(Integer, primary_key=True, index=True)
    name = Column(String, unique=True, nullable=False, index=True)
    label = Column(String, nullable=False)
    sort_order = Column(Integer, nullable=False, default=0)
    active = Column(Boolean, default=True, nullable=False)
    is_consumable = Column(Boolean, default=False, nullable=False)
    is_repairable = Column(Boolean, default=False, nullable=False)
    unit = Column(String, nullable=False, default="unidad")
    hint = Column(String, nullable=True)
    seed_key = Column(String, unique=True, nullable=True, index=True)


class ItemUnit(Base):
    __tablename__ = "item_units"

    id = Column(Integer, primary_key=True, index=True)
    item_id = Column(Integer, ForeignKey("items.id"), nullable=False, index=True)
    code = Column(String, unique=True, nullable=False, index=True)
    status = Column(String, nullable=False, default="en_stock", index=True)
    quantity = Column(Integer, nullable=False, default=1)
    created_at = Column(DateTime, nullable=False, default=datetime.utcnow)
    consumed_at = Column(DateTime, nullable=True)
    image_filename = Column(String, nullable=True)
    name = Column(String, nullable=True)
    description = Column(String, nullable=True)
    is_broken = Column(Boolean, default=False, nullable=False)
    labeled = Column(Boolean, default=False, nullable=False)
    damage_note = Column(String, nullable=True)
    repair_note = Column(String, nullable=True)
    modelo = Column(String, nullable=True)
    marca = Column(String, nullable=True)
    codigo_fabricante = Column(String, nullable=True)
    datos_extra = Column(String, nullable=True)
    identity_status = Column(String, nullable=True, index=True)
    modelo_tecnico_id = Column(Integer, nullable=True, index=True)
    numero_serie = Column(String, nullable=True)
    fecha_adquisicion = Column(String, nullable=True)
    observaciones_tecnicas = Column(String, nullable=True)
    estado_tecnico = Column(String, nullable=True)


class Repuesto(Base):
    __tablename__ = "repuestos"

    id = Column(Integer, primary_key=True, index=True)
    name = Column(String, nullable=False)
    part_number = Column(String, nullable=True, index=True)
    quantity = Column(Integer, nullable=False, default=1)
    marca = Column(String, nullable=True)
    source_unit_id = Column(Integer, ForeignKey("item_units.id"), nullable=True, index=True)
    source_code = Column(String, nullable=True)
    source_model = Column(String, nullable=True)
    reason = Column(String, nullable=True)
    observation = Column(String, nullable=True)
    place = Column(String, nullable=True)
    status = Column(String, nullable=False, default="disponible", index=True)
    created_at = Column(DateTime, nullable=False, default=datetime.utcnow)
    modelos = relationship("RepuestoModelo", cascade="all, delete-orphan")


class RepuestoModelo(Base):
    __tablename__ = "repuesto_modelos"

    id = Column(Integer, primary_key=True, index=True)
    repuesto_id = Column(Integer, ForeignKey("repuestos.id"), nullable=False, index=True)
    model_name = Column(String, nullable=False)
    model_key = Column(String, nullable=False, index=True)


class PiezaNecesidad(Base):
    __tablename__ = "pieza_necesidades"

    id = Column(Integer, primary_key=True, index=True)
    unit_id = Column(Integer, ForeignKey("item_units.id"), nullable=False, index=True)
    name = Column(String, nullable=False)
    part_number = Column(String, nullable=True)


class Marca(Base):
    __tablename__ = "marcas"

    id = Column(Integer, primary_key=True, index=True)
    name = Column(String, nullable=False)
    name_key = Column(String, nullable=False, unique=True, index=True)
    modelos = relationship("ModeloTecnico", back_populates="marca")


class ModeloTecnico(Base):
    __tablename__ = "modelos_tecnicos"
    __table_args__ = (UniqueConstraint("marca_id", "name_key", name="uq_modelo_marca_nombre"),)

    id = Column(Integer, primary_key=True, index=True)
    marca_id = Column(Integer, ForeignKey("marcas.id"), nullable=False, index=True)
    name = Column(String, nullable=False)
    name_key = Column(String, nullable=False, index=True)
    numero_comercial = Column(String, nullable=True)
    variante = Column(String, nullable=True)
    tipo = Column(String, nullable=True)
    tension = Column(String, nullable=True)
    potencia = Column(String, nullable=True)
    anio = Column(Integer, nullable=True)
    anio_aproximado = Column(Boolean, default=False, nullable=False)
    despiece_filename = Column(String, nullable=True)
    created_at = Column(DateTime, nullable=False, default=datetime.utcnow)
    marca = relationship("Marca", back_populates="modelos")
    componentes = relationship("ModeloComponente", back_populates="modelo", cascade="all, delete-orphan")


class ModeloComponente(Base):
    __tablename__ = "modelo_componentes"

    id = Column(Integer, primary_key=True, index=True)
    modelo_id = Column(Integer, ForeignKey("modelos_tecnicos.id"), nullable=False, index=True)
    name = Column(String, nullable=False)
    funcion = Column(String, nullable=False)
    codigo_original = Column(String, nullable=True)
    medidas = Column(String, nullable=True)
    fallas = Column(String, nullable=True)
    sort_order = Column(Integer, nullable=False, default=0)
    modelo = relationship("ModeloTecnico", back_populates="componentes")


class EventoTecnico(Base):
    __tablename__ = "eventos_tecnicos"

    id = Column(Integer, primary_key=True, index=True)
    unit_id = Column(Integer, ForeignKey("item_units.id"), nullable=False, index=True)
    falla = Column(String, nullable=True)
    sintomas = Column(String, nullable=True)
    sospecha = Column(String, nullable=True)
    diagnostico = Column(String, nullable=True)
    reparacion = Column(String, nullable=True)
    repuestos_texto = Column(String, nullable=True)
    repuestos_comprados = Column(String, nullable=True)
    costo_repuestos = Column(Integer, nullable=True)
    mano_obra = Column(Integer, nullable=True)
    otros_costos = Column(Integer, nullable=True)
    tecnico = Column(String, nullable=True)
    fecha_ingreso = Column(String, nullable=True)
    fecha_fin = Column(String, nullable=True)
    estado_tecnico = Column(String, nullable=True)
    user_id = Column(Integer, ForeignKey("users.id"), nullable=True)
    user_name = Column(String, nullable=True)
    created_at = Column(DateTime, nullable=False, default=datetime.utcnow)


class EventoFoto(Base):
    __tablename__ = "evento_fotos"

    id = Column(Integer, primary_key=True, index=True)
    evento_id = Column(Integer, ForeignKey("eventos_tecnicos.id"), nullable=False, index=True)
    filename = Column(String, nullable=False)
    created_at = Column(DateTime, nullable=False, default=datetime.utcnow)


class EventoRepuesto(Base):
    __tablename__ = "evento_repuestos"

    id = Column(Integer, primary_key=True, index=True)
    evento_id = Column(Integer, ForeignKey("eventos_tecnicos.id"), nullable=False, index=True)
    repuesto_id = Column(Integer, ForeignKey("repuestos.id"), nullable=True, index=True)
    item_id = Column(Integer, ForeignKey("items.id"), nullable=True)
    unit_id = Column(Integer, ForeignKey("item_units.id"), nullable=True)
    name = Column(String, nullable=False)
    quantity = Column(Integer, nullable=False, default=1)
    costo = Column(Integer, nullable=True)
    solicitud_id = Column(Integer, nullable=True)


class Cotizacion(Base):
    __tablename__ = "cotizaciones"

    id = Column(Integer, primary_key=True, index=True)
    unit_id = Column(Integer, ForeignKey("item_units.id"), nullable=True, index=True)
    modelo_tecnico_id = Column(Integer, ForeignKey("modelos_tecnicos.id"), nullable=True, index=True)
    repuesto_id = Column(Integer, ForeignKey("repuestos.id"), nullable=True, index=True)
    tipo = Column(String, nullable=False, index=True)
    descripcion = Column(String, nullable=False)
    marca = Column(String, nullable=True)
    modelo = Column(String, nullable=True)
    proveedor = Column(String, nullable=True)
    url = Column(String, nullable=True)
    fecha = Column(String, nullable=True)
    precio = Column(Integer, nullable=False)
    user_id = Column(Integer, ForeignKey("users.id"), nullable=True)
    created_at = Column(DateTime, nullable=False, default=datetime.utcnow)


class ReglaEvaluacion(Base):
    __tablename__ = "reglas_evaluacion"

    id = Column(Integer, primary_key=True, index=True)
    corte_reparar = Column(Integer, nullable=False, default=33)
    corte_reemplazar = Column(Integer, nullable=False, default=50)


class SolicitudCompra(Base):
    __tablename__ = "solicitudes_compra"

    id = Column(Integer, primary_key=True, index=True)
    unit_id = Column(Integer, ForeignKey("item_units.id"), nullable=False, index=True)
    evento_id = Column(Integer, ForeignKey("eventos_tecnicos.id"), nullable=True, index=True)
    name = Column(String, nullable=False)
    part_number = Column(String, nullable=True)
    quantity = Column(Integer, nullable=False, default=1)
    note = Column(String, nullable=True)
    user_id = Column(Integer, ForeignKey("users.id"), nullable=True)
    user_name = Column(String, nullable=True)
    status = Column(String, nullable=False, default="pendiente")
    created_at = Column(DateTime, nullable=False, default=datetime.utcnow)


class EvaluacionDecision(Base):
    __tablename__ = "evaluacion_decisiones"

    id = Column(Integer, primary_key=True, index=True)
    unit_id = Column(Integer, ForeignKey("item_units.id"), nullable=False, index=True)
    decision = Column(String, nullable=False)
    note = Column(String, nullable=True)
    user_id = Column(Integer, ForeignKey("users.id"), nullable=True)
    user_name = Column(String, nullable=True)
    created_at = Column(DateTime, nullable=False, default=datetime.utcnow)


class ConsultaPublica(Base):
    __tablename__ = "consultas_publicas"

    id = Column(Integer, primary_key=True, index=True)
    modelo_tecnico_id = Column(Integer, nullable=False, index=True)
    kind = Column(String, nullable=False, index=True)
    query = Column(String, nullable=False)
    payload = Column(String, nullable=True)
    error = Column(String, nullable=True)
    consulted_at = Column(DateTime, nullable=False, default=datetime.utcnow)


class CatalogoAuditoria(Base):
    __tablename__ = "catalogo_auditoria"

    id = Column(Integer, primary_key=True, index=True)
    entity = Column(String, nullable=False, index=True)
    entity_id = Column(Integer, nullable=True)
    action = Column(String, nullable=False)
    summary = Column(String, nullable=True)
    user_id = Column(Integer, ForeignKey("users.id"), nullable=True)
    user_name = Column(String, nullable=True)
    created_at = Column(DateTime, nullable=False, default=datetime.utcnow)


class CatalogoMarca(Base):
    __tablename__ = "catalogo_marcas"

    id = Column(Integer, primary_key=True, index=True)
    name = Column(String, nullable=False)
    name_key = Column(String, nullable=False, unique=True, index=True)
    created_at = Column(DateTime, nullable=False, default=datetime.utcnow)


class CatalogoTipo(Base):
    __tablename__ = "catalogo_tipos"

    id = Column(Integer, primary_key=True, index=True)
    name = Column(String, nullable=False)
    name_key = Column(String, nullable=False, unique=True, index=True)
    sort_order = Column(Integer, nullable=False, default=0)


class CatalogoModelo(Base):
    __tablename__ = "catalogo_modelos"
    __table_args__ = (UniqueConstraint("marca_id", "name_key", name="uq_catalogo_modelo_marca"),)

    id = Column(Integer, primary_key=True, index=True)
    marca_id = Column(Integer, ForeignKey("catalogo_marcas.id"), nullable=False, index=True)
    tipo_id = Column(Integer, ForeignKey("catalogo_tipos.id"), nullable=False, index=True)
    name = Column(String, nullable=False)
    name_key = Column(String, nullable=False, index=True)
    created_at = Column(DateTime, nullable=False, default=datetime.utcnow)


class CatalogoVariante(Base):
    __tablename__ = "catalogo_variantes"

    id = Column(Integer, primary_key=True, index=True)
    modelo_id = Column(Integer, ForeignKey("catalogo_modelos.id"), nullable=False, index=True)
    codigo_fabricante = Column(String, nullable=True)
    codigo_key = Column(String, nullable=True, unique=True, index=True)
    denominacion = Column(String, nullable=True)
    tension = Column(String, nullable=True)
    frecuencia = Column(String, nullable=True)
    potencia = Column(String, nullable=True)
    velocidad = Column(String, nullable=True)
    anio_desde = Column(Integer, nullable=True)
    anio_hasta = Column(Integer, nullable=True)
    anio_aproximado = Column(Boolean, default=False, nullable=False)
    observaciones = Column(String, nullable=True)
    created_at = Column(DateTime, nullable=False, default=datetime.utcnow)


class CatalogoFuente(Base):
    __tablename__ = "catalogo_fuentes"

    id = Column(Integer, primary_key=True, index=True)
    titulo = Column(String, nullable=False)
    url = Column(String, nullable=True)
    clase = Column(String, nullable=False, default="oficial")
    nota = Column(String, nullable=True)
    consultado_en = Column(String, nullable=True)
    created_at = Column(DateTime, nullable=False, default=datetime.utcnow)


class CatalogoComponente(Base):
    __tablename__ = "catalogo_componentes"

    id = Column(Integer, primary_key=True, index=True)
    name = Column(String, nullable=False)
    name_key = Column(String, nullable=False, index=True)
    funcion = Column(String, nullable=False)
    descripcion = Column(String, nullable=True)
    tipo_pieza = Column(String, nullable=False, index=True)
    codigo_original = Column(String, nullable=True)
    codigo_key = Column(String, nullable=True, index=True)
    material = Column(String, nullable=True)
    especificacion_electrica = Column(String, nullable=True)
    fallas = Column(String, nullable=True)
    fuente_id = Column(Integer, ForeignKey("catalogo_fuentes.id"), nullable=True)
    created_at = Column(DateTime, nullable=False, default=datetime.utcnow)


class CatalogoCodigo(Base):
    __tablename__ = "catalogo_codigos"

    id = Column(Integer, primary_key=True, index=True)
    componente_id = Column(Integer, ForeignKey("catalogo_componentes.id"), nullable=False, index=True)
    codigo = Column(String, nullable=False)
    codigo_key = Column(String, nullable=False, index=True)
    kind = Column(String, nullable=False, default="alternativo")


class CatalogoAplicacion(Base):
    __tablename__ = "catalogo_aplicaciones"

    id = Column(Integer, primary_key=True, index=True)
    componente_id = Column(Integer, ForeignKey("catalogo_componentes.id"), nullable=False, index=True)
    variante_id = Column(Integer, ForeignKey("catalogo_variantes.id"), nullable=False, index=True)
    posicion = Column(String, nullable=True)
    cantidad = Column(Integer, nullable=False, default=1)


class CatalogoAtributo(Base):
    __tablename__ = "catalogo_atributos"
    __table_args__ = (UniqueConstraint("tipo_pieza", "name_key", name="uq_catalogo_atributo_tipo"),)

    id = Column(Integer, primary_key=True, index=True)
    tipo_pieza = Column(String, nullable=False, index=True)
    name = Column(String, nullable=False)
    name_key = Column(String, nullable=False)
    unidad = Column(String, nullable=True)
    sort_order = Column(Integer, nullable=False, default=0)


class CatalogoMedicion(Base):
    __tablename__ = "catalogo_mediciones"

    id = Column(Integer, primary_key=True, index=True)
    componente_id = Column(Integer, ForeignKey("catalogo_componentes.id"), nullable=False, index=True)
    atributo = Column(String, nullable=False)
    valor = Column(String, nullable=False)
    unidad = Column(String, nullable=True)
    fuente_id = Column(Integer, ForeignKey("catalogo_fuentes.id"), nullable=True)


class CatalogoCompatibilidad(Base):
    __tablename__ = "catalogo_compatibilidades"

    id = Column(Integer, primary_key=True, index=True)
    origen_id = Column(Integer, ForeignKey("catalogo_componentes.id"), nullable=False, index=True)
    equivalente_id = Column(Integer, ForeignKey("catalogo_componentes.id"), nullable=False, index=True)
    estado = Column(String, nullable=False, index=True)
    evidencia = Column(String, nullable=True)
    fuente_id = Column(Integer, ForeignKey("catalogo_fuentes.id"), nullable=True)
    nota = Column(String, nullable=True)
    user_id = Column(Integer, ForeignKey("users.id"), nullable=True)
    user_name = Column(String, nullable=True)
    verificado_en = Column(String, nullable=True)
    created_at = Column(DateTime, nullable=False, default=datetime.utcnow)


class CatalogoValidacion(Base):
    __tablename__ = "catalogo_validaciones"

    id = Column(Integer, primary_key=True, index=True)
    compatibilidad_id = Column(Integer, ForeignKey("catalogo_compatibilidades.id"), nullable=False, index=True)
    estado = Column(String, nullable=False)
    evidencia = Column(String, nullable=True)
    nota = Column(String, nullable=True)
    user_id = Column(Integer, ForeignKey("users.id"), nullable=True)
    user_name = Column(String, nullable=True)
    created_at = Column(DateTime, nullable=False, default=datetime.utcnow)


class CatalogoDocumento(Base):
    __tablename__ = "catalogo_documentos"

    id = Column(Integer, primary_key=True, index=True)
    variante_id = Column(Integer, ForeignKey("catalogo_variantes.id"), nullable=True, index=True)
    componente_id = Column(Integer, ForeignKey("catalogo_componentes.id"), nullable=True, index=True)
    kind = Column(String, nullable=False)
    titulo = Column(String, nullable=False)
    url = Column(String, nullable=True)
    fuente_id = Column(Integer, ForeignKey("catalogo_fuentes.id"), nullable=True)
    created_at = Column(DateTime, nullable=False, default=datetime.utcnow)


class CatalogoZona(Base):
    __tablename__ = "catalogo_zonas"

    id = Column(Integer, primary_key=True, index=True)
    documento_id = Column(Integer, ForeignKey("catalogo_documentos.id"), nullable=False, index=True)
    componente_id = Column(Integer, ForeignKey("catalogo_componentes.id"), nullable=True, index=True)
    posicion = Column(String, nullable=True)
    x = Column(Float, nullable=False)
    y = Column(Float, nullable=False)
    w = Column(Float, nullable=False)
    h = Column(Float, nullable=False)


class CatalogoCotizacion(Base):
    __tablename__ = "catalogo_cotizaciones"

    id = Column(Integer, primary_key=True, index=True)
    componente_id = Column(Integer, ForeignKey("catalogo_componentes.id"), nullable=True, index=True)
    variante_id = Column(Integer, ForeignKey("catalogo_variantes.id"), nullable=True, index=True)
    precio = Column(Integer, nullable=False)
    moneda = Column(String, nullable=False)
    proveedor = Column(String, nullable=False)
    url = Column(String, nullable=True)
    fecha = Column(String, nullable=True)
    disponibilidad = Column(String, nullable=True)
    variante_texto = Column(String, nullable=True)
    fuente_id = Column(Integer, ForeignKey("catalogo_fuentes.id"), nullable=True)
    created_at = Column(DateTime, nullable=False, default=datetime.utcnow)


class UnitPhoto(Base):
    __tablename__ = "unit_photos"

    id = Column(Integer, primary_key=True, index=True)
    unit_id = Column(Integer, ForeignKey("item_units.id"), nullable=False, index=True)
    filename = Column(String, nullable=False)
    position = Column(Integer, nullable=False, default=0)
    created_at = Column(DateTime, nullable=False, default=datetime.utcnow)


class Rotura(Base):
    __tablename__ = "roturas"

    id = Column(Integer, primary_key=True, index=True)
    unit_id = Column(Integer, ForeignKey("item_units.id"), nullable=False, index=True)
    damage_note = Column(String, nullable=True)
    repair_note = Column(String, nullable=True)
    fix_note = Column(String, nullable=True)
    broken_at = Column(DateTime, nullable=False, default=datetime.utcnow)
    fixed_at = Column(DateTime, nullable=True)


class Transport(Base):
    __tablename__ = "transportes"

    id = Column(Integer, primary_key=True, index=True)
    kind = Column(String, nullable=False, index=True)
    name = Column(String, nullable=False)
    plate = Column(String, nullable=True, unique=True, index=True)
    image_filename = Column(String, nullable=True)
    last_service_at = Column(DateTime, nullable=True)
    last_service_km = Column(Integer, nullable=True)
    next_service_km = Column(Integer, nullable=True)
    current_km = Column(Integer, nullable=True)
    is_broken = Column(Boolean, default=False, nullable=False)
    damage_note = Column(String, nullable=True)
    in_repair = Column(Boolean, default=False, nullable=False)


class TransportUse(Base):
    __tablename__ = "transporte_usos"

    id = Column(Integer, primary_key=True, index=True)
    transport_id = Column(Integer, ForeignKey("transportes.id"), nullable=False, index=True)
    cart_id = Column(Integer, ForeignKey("transportes.id"), nullable=True, index=True)
    person = Column(String, nullable=False)
    left_at = Column(DateTime, nullable=False)
    returned_at = Column(DateTime, nullable=True)
    km = Column(Integer, nullable=True)
    external_vehicle = Column(String, nullable=True)
    with_transport_id = Column(Integer, ForeignKey("transportes.id"), nullable=True, index=True)
    obra = Column(String, nullable=True)


class TransportFine(Base):
    __tablename__ = "transporte_multas"

    id = Column(Integer, primary_key=True, index=True)
    transport_id = Column(Integer, ForeignKey("transportes.id"), nullable=False, index=True)
    occurred_at = Column(DateTime, nullable=False)
    person = Column(String, nullable=False)
    paid = Column(Boolean, default=False, nullable=False)
    use_id = Column(Integer, ForeignKey("transporte_usos.id"), nullable=True)
    image_filename = Column(String, nullable=True)
    status = Column(String, nullable=False, default="a_pagar")
    amount = Column(Integer, nullable=True)
    voluntary = Column(Boolean, nullable=True)
    acta = Column(String, nullable=True)
    infraccion = Column(String, nullable=True)
    lugar_infraccion = Column(String, nullable=True)
    municipal_section = Column(String, nullable=True)
    issued_at = Column(DateTime, nullable=True)
    due_at = Column(DateTime, nullable=True)
    consulted_at = Column(DateTime, nullable=True)
    claim_reason = Column(String, nullable=True)


class TransportNote(Base):
    __tablename__ = "transporte_notas"

    id = Column(Integer, primary_key=True, index=True)
    transport_id = Column(Integer, ForeignKey("transportes.id"), nullable=False, index=True)
    description = Column(String, nullable=False)
    observed_by = Column(String, nullable=True)
    created_at = Column(DateTime, nullable=False, default=datetime.utcnow)


class TransportRepair(Base):
    __tablename__ = "transporte_reparaciones"

    id = Column(Integer, primary_key=True, index=True)
    transport_id = Column(Integer, ForeignKey("transportes.id"), nullable=False, index=True)
    reason = Column(String, nullable=False)
    place = Column(String, nullable=False)
    taken_by = Column(String, nullable=False)
    sent_at = Column(DateTime, nullable=False)
    returned_at = Column(DateTime, nullable=True)
    picked_up_by = Column(String, nullable=True)
    cost = Column(Integer, nullable=True)
    fix_note = Column(String, nullable=True)
    still_broken = Column(Boolean, default=False, nullable=False)


class TransportServicePlace(Base):
    __tablename__ = "transporte_lugares_service"

    id = Column(Integer, primary_key=True, index=True)
    transport_id = Column(Integer, ForeignKey("transportes.id"), nullable=False, index=True)
    name = Column(String, nullable=False)
    phone = Column(String, nullable=True)
    address = Column(String, nullable=True)
    website = Column(String, nullable=True)


class UnitDepotZone(Base):
    __tablename__ = "unit_depot_zones"

    id = Column(Integer, primary_key=True, index=True)
    unit_id = Column(Integer, ForeignKey("item_units.id"), nullable=False, index=True)
    zone_id = Column(Integer, ForeignKey("zones.id"), nullable=False, index=True)
    quantity = Column(Integer, nullable=False, default=0)


class ItemDepotZone(Base):
    __tablename__ = "item_depot_zones"
    __table_args__ = (
        UniqueConstraint("item_id", "zone_id", name="uq_item_depot_zone"),
    )

    id = Column(Integer, primary_key=True, index=True)
    item_id = Column(Integer, ForeignKey("items.id"), nullable=False, index=True)
    zone_id = Column(Integer, ForeignKey("zones.id"), nullable=False, index=True)
    quantity = Column(Integer, nullable=False, default=0)


class HistoryUnit(Base):
    __tablename__ = "history_units"

    id = Column(Integer, primary_key=True, index=True)
    history_id = Column(Integer, ForeignKey("historal.id"), nullable=False, index=True)
    unit_id = Column(Integer, ForeignKey("item_units.id"), nullable=False, index=True)
    amount = Column(Integer, nullable=True)


class EmailReport(Base):
    __tablename__ = "email_reports"

    id = Column(Integer, primary_key=True, index=True)
    name = Column(String, nullable=False)
    enabled = Column(Boolean, default=True, nullable=False)
    frequency = Column(String, nullable=False, default="monthly")
    combine = Column(Boolean, default=True, nullable=False)
    item_ids = Column(String, nullable=True)
    kind = Column(String, nullable=False, default="pending")
    last_sent = Column(DateTime, nullable=True)


class DeletedItem(Base):
    __tablename__ = "deleted_items"

    id = Column(Integer, primary_key=True, index=True)
    item_id = Column(Integer, index=True)
    name = Column(String)
    description = Column(String)
    category = Column(String)
    status = Column(Integer)  
    deletion_reason = Column(String)
    deleted_at = Column(DateTime, default=datetime.utcnow)


class PreparedTrip(Base):
    __tablename__ = "prepared_trips"

    id = Column(Integer, primary_key=True, index=True)
    place = Column(String, nullable=False, index=True)
    name = Column(String, nullable=True)
    prepared_by = Column(String, nullable=False)
    pickup_person = Column(String, nullable=True)
    note = Column(String, nullable=True)
    status = Column(String, nullable=False, default="ready", index=True)
    created_at = Column(DateTime, nullable=False)
    taken_at = Column(DateTime, nullable=True)
    cancelled_at = Column(DateTime, nullable=True)
    user_id = Column(Integer, ForeignKey("users.id"), nullable=True)
    viaje_id = Column(Integer, ForeignKey("viajes.id"), nullable=True)
    lines = relationship("PreparedTripLine", back_populates="trip", cascade="all, delete-orphan")


class PreparedTripLine(Base):
    __tablename__ = "prepared_trip_lines"

    id = Column(Integer, primary_key=True, index=True)
    trip_id = Column(Integer, ForeignKey("prepared_trips.id"), nullable=False, index=True)
    item_id = Column(Integer, ForeignKey("items.id"), nullable=False, index=True)
    quantity = Column(Integer, nullable=False, default=1)
    unit_id = Column(Integer, ForeignKey("item_units.id"), nullable=True, index=True)
    code = Column(String, nullable=True)
    label = Column(String, nullable=True)
    trip = relationship("PreparedTrip", back_populates="lines")
    item = relationship("Item")
    unit = relationship("ItemUnit")
