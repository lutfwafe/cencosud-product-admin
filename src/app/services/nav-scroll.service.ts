import { Injectable } from '@angular/core';
import { BehaviorSubject } from 'rxjs';

@Injectable({
  providedIn: 'root'
})
export class NavScrollService {
  readonly isNavVisible$ = new BehaviorSubject<boolean>(true);

  setNavVisible(isVisible: boolean): void {
    if (this.isNavVisible$.value !== isVisible) {
      this.isNavVisible$.next(isVisible);
    }
  }

  reset(): void {
    this.setNavVisible(true);
  }
}
