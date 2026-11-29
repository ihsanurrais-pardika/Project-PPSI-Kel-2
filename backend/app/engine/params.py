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

    # Bobot objective yang sama dengan ObjectiveWeights pada model CP-SAT.
    w_gap: int = Field(10, ge=0)
    w_pref: int = Field(4, ge=0)
    w_spread: int = Field(3, ge=0)
    w_waste: int = Field(1, ge=0)

    @model_validator(mode="after")
    def validate_population_settings(self) -> "GAParams":
        if self.elite_count >= self.population_size:
            raise ValueError("elite_count harus lebih kecil dari population_size.")
        if self.tournament_size > self.population_size:
            raise ValueError("tournament_size tidak boleh melebihi population_size.")
        return self