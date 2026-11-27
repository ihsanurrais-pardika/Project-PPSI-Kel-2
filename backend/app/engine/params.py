from typing import Optional
from pydantic import BaseModel, Field, model_validator


class GAParams(BaseModel):
    """Parameter GA (NF-12). Semua nilai ini disimpan sebagai log tiap run."""
    population_size: int = Field(40, ge=4, le=500)
    generations: int = Field(80, ge=1, le=5000)
    crossover_rate: float = Field(0.85, ge=0, le=1)
    mutation_rate: float = Field(0.03, ge=0, le=1)
    tournament_size: int = Field(3, ge=2, le=20)
    elite_count: int = Field(2, ge=0, le=50)
    stagnation_limit: int = Field(30, ge=1, le=1000)
    seed: Optional[int] = Field(None, ge=0, le=2**31 - 1)

    # Bobot soft constraint (selaras kolom bobot_* di KonfigurasiAlgoritma)
    w_pref: float = Field(4, ge=0)        # bobot_preferensi_hari
    w_condition: float = Field(3, ge=0)   # bobot_kondisi_pribadi
    w_daily_load: float = Field(2, ge=0)  # bobot_beban_harian
    w_balance: float = Field(1, ge=0)     # bobot_pemerataan

    max_daily_slots_lecturer: int = Field(4, ge=1)   # batas slot mengajar dosen/hari
    max_daily_slots_group: int = Field(5, ge=1)      # batas slot kuliah rombel/hari
    max_consecutive_slots: int = Field(3, ge=1)      # batas mengajar beruntun

    @model_validator(mode="after")
    def validate_population_settings(self) -> "GAParams":
        if self.elite_count >= self.population_size:
            raise ValueError("elite_count harus lebih kecil dari population_size.")
        if self.tournament_size > self.population_size:
            raise ValueError("tournament_size tidak boleh melebihi population_size.")
        return self