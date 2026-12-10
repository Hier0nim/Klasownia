export interface CabinetTask {
  id: string;
  title: string;
  url: string;
}

export interface CabinetRound {
  number: number;
  boxes: { id: string; taskId: string; opened: boolean }[];
}

export interface CabinetSet {
  id: string;
  name: string;
  color: number;
  demo?: boolean;
  tasks: CabinetTask[];
  round: CabinetRound | null;
}

export interface CabinetState {
  activeId: string | null;
  machines: CabinetSet[];
}
