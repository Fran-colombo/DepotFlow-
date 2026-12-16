from enum import Enum
from pydantic import BaseModel, ConfigDict, Field
from typing import List, Optional


class ActionEnum(str, Enum):
    add = "add"
    rest = "rest"

class ItemBaseDTO(BaseModel):
    name: str
    description: str
    quantity: int = Field(..., ge=0)

class ItemCreateDTO(ItemBaseDTO):
    category: str
    shed_id: Optional[int] = None
    zone_id: Optional[int] = None
    track_units: bool = True
    inner_quantity: bool = False
    codes: Optional[List[str]] = None
    code_prefix: Optional[str] = None
    aliases: Optional[str] = None
    stock_entry: Optional[str] = "ingreso"
    entry_note: Optional[str] = None
    entry_person: Optional[str] = None
    occurredAt: Optional[str] = None

class ExtraDatoDTO(BaseModel):
    etiqueta: str = ""
    valor: str = ""


class PieceNameDTO(BaseModel):
    code: Optional[str] = None
    prefix: Optional[str] = None
    name: str
    quantity: Optional[int] = None
    marca: Optional[str] = None
    codigo_fabricante: Optional[str] = None
    identity_status: Optional[str] = None
    extras: Optional[List[ExtraDatoDTO]] = None


class UnitContentDTO(BaseModel):
    id: int
    quantity: int


class UnitRenameDTO(BaseModel):
    id: int
    name: str
    marca: Optional[str] = None
    codigo_fabricante: Optional[str] = None
    identity_status: Optional[str] = None
    extras: Optional[List[ExtraDatoDTO]] = None


class ItemUpdateDTO(BaseModel):
    # name: str
    # description: Optional[str] = None
    quantity: Optional[int] = None  
    action: ActionEnum
    codes: Optional[List[str]] = None
    piece_names: Optional[List[PieceNameDTO]] = None
    renames: Optional[List[UnitRenameDTO]] = None
    contents: Optional[List[UnitContentDTO]] = None
    zone_id: Optional[int] = None
    stock_entry: Optional[str] = "ingreso"
    entry_note: Optional[str] = None
    entry_person: Optional[str] = None
    occurredAt: Optional[str] = None

class MoveItemDTO(BaseModel):
    item_id: int
    quantity: int
    from_shed_id: int
    to_shed_id: int
    from_zone_id: Optional[int] = None
    to_zone_id: Optional[int] = None


    model_config = ConfigDict(from_attributes=True)
