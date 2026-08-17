import { Component, OnInit, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormControl, FormGroup, FormsModule, ReactiveFormsModule, Validators } from '@angular/forms';
import { IonicModule } from '@ionic/angular';
import { SharedModule } from '../../shared/shared-module';
import { RouterModule } from '@angular/router';
import { FirebaseService } from 'src/app/services/firebase';
import { User } from 'src/app/models/user.model';
import { Utils } from 'src/app/services/utils';
import { AccessControlService } from 'src/app/services/access-control';

@Component({
  selector: 'app-auth',
  templateUrl: './auth.page.html',
  styleUrls: ['./auth.page.scss'],
  standalone: true,
  imports: [
    IonicModule,
    CommonModule,
    FormsModule,
    ReactiveFormsModule,
    SharedModule,
    RouterModule
  ]
})
export class AuthPage implements OnInit {

  form = new FormGroup({
    email: new FormControl('', [Validators.required, Validators.email]),
    password: new FormControl('', [Validators.required])
  })

  FirebaseSvc = inject(FirebaseService);
  utilsSvc = inject(Utils)
  accessControl = inject(AccessControlService);

  ngOnInit() { }

  async submit() {
    if (this.form.valid) {

      const loading = await this.utilsSvc.loading();
      await loading.present();



      this.FirebaseSvc.signIn(this.form.value as User).then(res => {

        this.getUserInfo(res.user.uid);
      }).catch(error => {
        console.log(error);

        this.utilsSvc.presentToast({
          message: error.message,
          duration: 2500,
          color: 'primary',
          position: 'middle',
          icon: 'alert-circle-outline'
        })

      }).finally(() => {
        loading.dismiss();
      })
    }
  }


  async getUserInfo(uid: string) {
    const loading = await this.utilsSvc.loading();
    await loading.present();

    let path = `users/${uid}`;

    this.FirebaseSvc.getDocument(path).then(async (user: any) => {
      if (user) {
        const normalizedUser = {
          ...user,
          role: user.role === 'operator' ? 'movilizador' : user.role
        };

        if (!['admin', 'backoffice', 'movilizador'].includes(normalizedUser.role)) {
          await this.FirebaseSvc.signOut();
          this.utilsSvc.presentToast({
            message: 'Tu cuenta aún no tiene un rol asignado. Contacta a un administrador.',
            duration: 3500,
            color: 'warning',
            position: 'middle',
            icon: 'shield-half-outline'
          });
          return;
        }

        //Guardamos los datos en el equipo
        this.utilsSvc.saveInLocalStorage('user', normalizedUser);

        // La plataforma y el rol determinan la experiencia de entrada.
        const destination = this.accessControl.getDefaultRoute(normalizedUser.role);
        if (!destination) {
          await this.FirebaseSvc.signOut();
          this.utilsSvc.presentToast({
            message: this.accessControl.getPlatformDeniedMessage(),
            duration: 3500,
            color: 'warning',
            position: 'middle',
            icon: 'shield-half-outline'
          });
          return;
        }

        this.utilsSvc.routerLink(destination);
        this.form.reset();
      } else {
        // Una cuenta de Authentication sin perfil no se auto-registra.
        await this.FirebaseSvc.signOut();
        this.utilsSvc.presentToast({
          message: 'Tu cuenta no está habilitada. Solicita acceso a un administrador.',
          duration: 3500,
          color: 'warning',
          position: 'middle',
          icon: 'shield-half-outline'
        });
      }
    }).catch(error => {
      console.log(error);
      this.utilsSvc.presentToast({
        message: error.message,
        duration: 2500,
        color: 'primary',
        position: 'middle',
        icon: 'alert-circle-outline'
      });
    }).finally(() => {
      loading.dismiss();
    })
  }
}
